import { isRecord, SAMPLE_ID_PREFIX } from '@apps/shared';
import type { RoomStorage } from 'cloudflare:workers';
import { type Bucket, DELETED_AT_ONCE } from '../photos/bucket';
import { deleteFiles } from '../photos/cleanup';
import { forgetLeaving, keepLeaving, markLeaving, storedPhotosOf } from '../photos/ledger';
import { KEPT_WITHOUT_ROW_MS, LOOK_EVERY_MS } from '../photos/limits';
import type { Database } from './database';
import { isAllDeleted, type RoomRecords, type SavedRecord } from './room-records';
import { DATABASE_MS, within } from './time-limit';
import { countRows } from './write-budget';

/**
 * Deletes from R2 the photos that no device can show nor recover any more (decision 0034). Only the
 * room can tell, as it has the rows of the space. **R2 has no way back, so any doubt keeps the photo.**
 * A photo goes only if, in what the room has stored:
 *
 * 1. its row is deleted, with every cell; or
 * 2. its row is of a recipe that is deleted with every cell, as an app from before the photos leaves it; or
 * 3. it has no row, and hadn't for 30 days in a row when the room looked the time before this one. The
 *    device that uploaded it may be coming back right now, and has until the next time to tell of it.
 *
 * What prevents it, and why, is in the spec (`docs/specs/recipes-v1.md`, S8.3).
 */

/** Where the room keeps when it looked for the last time, and since when it saw photos without a row. */
export const PHOTOS_KEY = 'photos';

/** Batches of `DELETED_AT_ONCE` each time. The rest wait for the next one. */
export const MOST_BATCHES = 10;

/** How long it waits for the room to save what it has: 2 seconds in all. */
const SAVE_TURNS = 40;
const SAVE_TURN_MS = 50;

const RECIPES = 'recipes';
const RECIPE_PHOTOS = 'recipePhotos';

type Rows = ReadonlyMap<string, 'deleted' | 'kept'>;

interface Note {
  /** 0 if it has to look again as soon as it can. */
  readonly lookedAt: number;
  readonly withoutRow: ReadonlyMap<string, number>;
}

/** The table and the row of a record, or nothing for the store's values. */
function placeOf(key: string): readonly unknown[] {
  const place: unknown = JSON.parse(key);
  return Array.isArray(place) ? place : [];
}

/** Whether what was just saved may leave photos that nobody uses. */
export const mayFreePhotos = (saved: readonly SavedRecord[]): boolean =>
  saved.some(([key, cells]) => {
    const [table] = placeOf(key);
    return (table === RECIPES || table === RECIPE_PHOTOS) && isAllDeleted(cells);
  });

/** What the rows say of each photo, by its id. Undefined if the room can't be sure of all it has. */
export function readPhotoRows(readStored: RoomRecords['readStored']): Rows | undefined {
  const deletedRecipes = new Set<string>();
  const photos: { id: string; recipeId: unknown; isDeleted: boolean }[] = [];
  const isAll = readStored((key, cells) => {
    const [table, id] = placeOf(key);
    if (typeof id !== 'string') return;
    // A sample recipe can be added again with the same id.
    if (table === RECIPES && isAllDeleted(cells) && !id.includes(SAMPLE_ID_PREFIX)) {
      deletedRecipes.add(id);
    }
    if (table === RECIPE_PHOTOS) {
      const [, recipeId] = cells.recipeId ?? [];
      // R2 and D1 have the ids in lower case, however they were written.
      photos.push({ id: id.toLowerCase(), recipeId, isDeleted: isAllDeleted(cells) });
    }
  });
  if (!isAll) return undefined;
  const rows = new Map<string, 'deleted' | 'kept'>();
  for (const { id, recipeId, isDeleted } of photos) {
    const isGone = isDeleted || (typeof recipeId === 'string' && deletedRecipes.has(recipeId));
    if (rows.get(id) !== 'kept') rows.set(id, isGone ? 'deleted' : 'kept');
  }
  return rows;
}

function parseNote(text: string | undefined): Note {
  const note: unknown = text === undefined ? undefined : JSON.parse(text);
  if (!isRecord(note) || !isRecord(note.withoutRow)) return { lookedAt: 0, withoutRow: new Map() };
  const since = Object.entries(note.withoutRow).flatMap(([id, time]): [string, number][] =>
    typeof time === 'number' ? [[id, time]] : [],
  );
  return { lookedAt: Number(note.lookedAt) || 0, withoutRow: new Map(since) };
}

const noteToText = ({ lookedAt, withoutRow }: Note) =>
  JSON.stringify({ lookedAt, withoutRow: Object.fromEntries(withoutRow) });

/** The photos without a row, since when, and those whose time is over. */
function lookForLost(stored: readonly string[], rows: Rows, last: Note, now: number) {
  const without = stored.filter((id) => !rows.has(id));
  const withoutRow = new Map(without.map((id) => [id, last.withoutRow.get(id) ?? now]));
  const lost = without.filter(
    (id) => last.lookedAt - (last.withoutRow.get(id) ?? Infinity) >= KEPT_WITHOUT_ROW_MS,
  );
  // That many don't lose their row one by one: the rows must be what is missing.
  const areRowsMissing = without.length >= stored.length - without.length;
  if (areRowsMissing && lost.length > 0) {
    console.error(`Kept ${lost.length} photos without a row: only ${rows.size} photos have one`);
  }
  return { withoutRow, lost: new Set(areRowsMissing ? [] : lost) };
}

export interface RoomPhotosOptions {
  readonly storage: Pick<RoomStorage, 'get' | 'put'>;
  readonly db: Database;
  readonly bucket: Bucket;
  readonly readStored: RoomRecords['readStored'];
  readonly isSaved: RoomRecords['isSaved'];
  /** Its deletion takes the photos too, and nothing may be stored after it. */
  readonly isSpaceDeleted: () => Promise<boolean>;
}

export function createRoomPhotos({
  storage,
  db,
  bucket,
  readStored,
  isSaved,
  isSpaceDeleted,
}: RoomPhotosOptions) {
  /** Only one at a time, in order. */
  let last: Promise<void> = Promise.resolve();
  /** One that waits also sees what others would, as it reads all when it starts. */
  let isWaiting = false;
  /** Saves reading the note, or asking D1, each time that a device connects. */
  let lookedAt = -Infinity;

  const readNote = async () => parseNote(await storage.get<string>(PHOTOS_KEY));

  async function writeNote(note: Note): Promise<void> {
    if (await isSpaceDeleted()) return;
    await storage.put(PHOTOS_KEY, noteToText(note));
    void countRows(db, 1);
  }

  /**
   * The rows as they are stored now. A deletion comes in several messages, so it waits a moment for
   * those that are being saved.
   */
  async function readRows(): Promise<Rows> {
    for (let turn = 0; turn < SAVE_TURNS && !isSaved(); turn++) {
      await new Promise((resolve) => setTimeout(resolve, SAVE_TURN_MS));
    }
    const rows = readPhotoRows(readStored);
    if (rows === undefined) throw new Error('Not all of the space can be read');
    return rows;
  }

  /** Deletes some photos, if `mayGo` still says so when nobody can upload them any more. */
  async function deletePhotos(
    spaceId: string,
    ids: readonly string[],
    mayGo: (id: string, rows: Rows) => boolean,
  ): Promise<void> {
    const markedAt = Date.now();
    const marked = await within(DATABASE_MS, markLeaving(db, { spaceId, photoIds: ids, markedAt }));
    if (marked.length === 0 || (await isSpaceDeleted())) return;
    const rows = await readRows().catch(() => undefined);
    // Nothing may wait between reading the rows and deleting.
    const isGoing = (id: string) => rows !== undefined && mayGo(id, rows);
    const going = marked.filter(isGoing);
    if (going.length > 0) {
      await deleteFiles(
        bucket,
        going.map((photoId) => ({ spaceId, photoId })),
      );
      await within(DATABASE_MS, forgetLeaving(db, { spaceId, photoIds: going, markedAt }));
    }
    const staying = marked.filter((id) => !going.includes(id));
    if (staying.length > 0) {
      await within(DATABASE_MS, keepLeaving(db, { spaceId, photoIds: staying, markedAt }));
    }
    if (rows === undefined) throw new Error('Not all of the space can be read');
  }

  async function look(spaceId: string, isForLost: boolean): Promise<void> {
    // First, as most spaces have none, and this is much less than reading all the rows.
    const stored = await within(DATABASE_MS, storedPhotosOf(db, spaceId));
    if (stored.length === 0) return;
    const rows = await readRows();
    let lost: ReadonlySet<string> = new Set();
    if (isForLost) {
      const now = Date.now();
      const found = lookForLost(stored, rows, await readNote(), now);
      lost = found.lost;
      await writeNote({ lookedAt: now, withoutRow: found.withoutRow });
    }
    const mayGo = (id: string, now: Rows) =>
      now.get(id) === 'deleted' || (lost.has(id) && !now.has(id));
    const ids = stored.filter((id) => mayGo(id, rows));
    for (let batch = 0; batch * DELETED_AT_ONCE < ids.length; batch++) {
      if (batch === MOST_BATCHES) throw new Error('Too many for one time');
      const start = batch * DELETED_AT_ONCE;
      await deletePhotos(spaceId, ids.slice(start, start + DELETED_AT_ONCE), mayGo);
    }
  }

  /** Never rejects: what fails is tried again when the next device connects. */
  async function tryToLook(spaceId: string, isForLost: boolean): Promise<void> {
    try {
      if (spaceId === '' || (await isSpaceDeleted())) return;
      await look(spaceId, isForLost);
    } catch (error) {
      console.error('Could not delete all the photos that nobody uses yet', error);
      lookedAt = -Infinity;
      await readNote()
        .then((note) => (note.lookedAt === 0 ? undefined : writeNote({ ...note, lookedAt: 0 })))
        .catch(() => console.warn('Could not note that photos are left'));
    }
  }

  return {
    /** Something was deleted for good, and is stored. */
    afterDeletion(spaceId: string): Promise<void> {
      if (isWaiting) return last;
      isWaiting = true;
      last = last.then(() => {
        isWaiting = false;
        return tryToLook(spaceId, false);
      });
      return last;
    },

    /** Looks for all of them, also those without a row, unless it did in the last hours. */
    lookSometimes(spaceId: string): Promise<void> {
      last = last.then(async () => {
        const now = Date.now();
        if (now - lookedAt < LOOK_EVERY_MS) return;
        const note = await readNote().catch(() => undefined);
        if (note === undefined || now - note.lookedAt < LOOK_EVERY_MS) return;
        lookedAt = now;
        await tryToLook(spaceId, true);
      });
      return last;
    },
  };
}

export type RoomPhotos = ReturnType<typeof createRoomPhotos>;
