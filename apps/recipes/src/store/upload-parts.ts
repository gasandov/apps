import { countNested, SYNC_MESSAGE_LIMITS } from '@apps/shared';

import type { AppStore } from './create-store';
import { recipeOfRow } from './deletion-rule';
import { applyStamped, type Changes, type RowHashes, type StampedStore } from './mergeable-stamps';
import { assertCanUpload, type Relay } from './relay';
import {
  type CopyResult,
  createCopyClock,
  differingRows,
  newerCells,
  newerValues,
} from './relay-copy';

/**
 * Uploads in parts. The room refuses a message that is too large, and TinyBase
 * sends everything one copy changes in a single message. So a device with a lot
 * to send, on its first sync or after a long time offline, copies it to the
 * connected relay part by part.
 *
 * Nothing is remembered between parts: each call looks at what the relay still
 * lacks. So it is safe to stop at any moment and go on later, also with another
 * relay, and to edit or delete recipes in between.
 */

/** Well under the room's limit, so that slow phones can send it and the room can read it. */
export const PART_SIZE = 800_000;

/** An object or array counts as this many characters, so that one size covers both limits. */
const NESTED_SIZE = SYNC_MESSAGE_LIMITS.characters / SYNC_MESSAGE_LIMITS.nested;

/** For what the message has besides its rows: whom it is for, its id and the names of all tables. */
const ENVELOPE_SIZE = 600;

type Row = Readonly<{ tableId: string; rowId: string }>;

export type PartResult = CopyResult &
  Readonly<{
    /** Whether the relay now has everything. Then the part may also have been empty. */
    done: boolean;
    /** About how many characters the part takes in the message; 0 if there was nothing to copy. */
    size: number;
    /** Recipes still to copy, for showing progress. May count some that have nothing new. */
    recipesLeft: number;
  }>;

/** Never less than what it takes as sent, where a deleted value is a bit shorter. */
function sizeOf(content: unknown): number {
  const text = JSON.stringify(content);
  return Math.max(text.length, countNested(text) * NESTED_SIZE);
}

/**
 * What to keep in one part: each recipe with its rows, and then every other row
 * by itself, those of photos the last. The recipe comes after its rows, so that if it doesn't fit in one
 * part, other devices show it only when it is complete.
 */
function groupRows(
  rows: RowHashes,
  store: StampedStore,
  relay: StampedStore,
): Readonly<{ recipes: Row[][]; others: Row[][]; photos: Row[][] }> {
  const recipes = new Map<string, Row[]>();
  const others: Row[][] = [];
  const { recipes: recipeRows, recipePhotos, ...otherTables } = rows;
  for (const [tableId, hashes] of [
    ...Object.entries(otherTables),
    ['recipes', recipeRows],
  ] as const) {
    for (const rowId of Object.keys(hashes ?? {})) {
      const row = { tableId, rowId };
      // A deleted row no longer says whose it was, but the relay may still know.
      const recipeIdCell =
        store.getCell(tableId, rowId, 'recipeId') || relay.getCell(tableId, rowId, 'recipeId');
      const recipeId = recipeOfRow(tableId, rowId, recipeIdCell);
      const group = recipeId === undefined ? undefined : recipes.get(recipeId);
      if (group !== undefined) {
        group.push(row);
      } else if (recipeId === undefined) {
        others.push([row]);
      } else {
        recipes.set(recipeId, [row]);
      }
    }
  }
  const photos = Object.keys(recipePhotos ?? {}).map((rowId) => [
    { tableId: 'recipePhotos', rowId },
  ]);
  return { recipes: [...recipes.values()], others, photos };
}

/**
 * Copies to the relay as much of what it lacks as fits in one message. Call it
 * until `done`, each time after the server has the last part: TinyBase joins what
 * wasn't sent yet in one answer.
 *
 * After each part, call the synchronizer's `save()`, as TinyBase by itself doesn't
 * send what only got a new time, such as a sample that came back. The server
 * doesn't say when it has the part: call `load()`, which asks for its hashes (see
 * `readServerHashes`), until they are those of the relay.
 *
 * A recipe goes with all its rows. If it is larger than a part, it gets parts of
 * its own, cut between rows; a single row is never cut, even if it is larger.
 *
 * The rows of photos never share a part with anything else, and go when there is
 * nothing else to copy. The room refuses a whole message, so if the space is full,
 * a photo must not take a recipe with it.
 *
 * If the room refuses a part, the relay already has it and would send it whole
 * again. Connect a new relay, let it download, and go on with a smaller `size`.
 * `now` is the server's time, as in `copyToRelay`.
 */
export function copyPartToRelay(
  store: AppStore,
  relay: Relay,
  { size: maxSize = PART_SIZE, now = Date.now() }: Readonly<{ size?: number; now?: number }> = {},
): PartResult {
  assertCanUpload(relay);
  const clock = createCopyClock(now);
  const { recipes, others, photos } = groupRows(differingRows(store, relay), store, relay);

  const part: Changes = {};
  let partSize = ENVELOPE_SIZE;
  const isEmpty = () => partSize === ENVELOPE_SIZE;
  const fits = (size: number) => partSize + size <= maxSize;

  /** The rows of a group that have something to copy, with their sizes. */
  const readGroup = (group: readonly Row[]) => {
    const rows: Record<string, Record<string, true>> = {};
    group.forEach(({ tableId, rowId }) => ((rows[tableId] ??= {})[rowId] = true));
    const changes = newerCells(store, relay, rows, clock);
    return group.flatMap(({ tableId, rowId }) => {
      const cells = changes[tableId]?.[rowId];
      return cells ? [{ tableId, rowId, cells, size: sizeOf({ [rowId]: [cells] }) }] : [];
    });
  };
  const add = ({ tableId, rowId, cells, size }: ReturnType<typeof readGroup>[number]) => {
    (part[tableId] ??= {})[rowId] = cells;
    partSize += size;
  };

  /** Adds groups while they fit. Returns the index of the first one left out, if any. */
  const addGroups = (groups: readonly (readonly Row[])[]): number | undefined => {
    for (const [index, group] of groups.entries()) {
      const rows = readGroup(group);
      if (rows.length === 0 || fits(rows.reduce((sum, { size }) => sum + size, 0))) {
        rows.forEach(add);
        continue;
      }
      if (isEmpty()) {
        for (const row of rows) {
          if (!isEmpty() && !fits(row.size)) {
            break;
          }
          add(row);
        }
      }
      return index;
    }
    return undefined;
  };
  const notDone = (index: number): PartResult => ({
    ...clock.result(),
    done: false,
    size: partSize,
    recipesLeft: Math.max(0, recipes.length - index),
  });

  const leftOut = addGroups([...recipes, ...others]);
  if (leftOut !== undefined) {
    applyStamped(relay, part);
    return notDone(leftOut);
  }

  const values = newerValues(store, relay, clock);
  const valuesSize = Object.keys(values).length > 0 ? sizeOf(values) : 0;
  const isWithValues = isEmpty() || fits(valuesSize);
  applyStamped(relay, part, isWithValues ? values : {});
  if (!isWithValues) {
    return notDone(recipes.length);
  }
  partSize += valuesSize;
  if (!isEmpty()) {
    const done = photos.every((group) => readGroup(group).length === 0);
    return { ...notDone(recipes.length), done };
  }

  const isAll = addGroups(photos) === undefined;
  applyStamped(relay, part);
  return { ...notDone(recipes.length), done: isAll, size: isEmpty() ? 0 : partSize };
}
