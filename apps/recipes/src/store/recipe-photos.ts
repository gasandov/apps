import { photoIdOf } from '@/lib/photo-files';

import { MAX_AHEAD_MS, msOf, timeJustAfter } from './change-times';
import type { AppStore } from './create-store';
import { daysLeft } from './deletion-clock';
import { deleteRest } from './deletion-rule';
import { applyServerStamped } from './future-edits';
import { allCells, type Cells, type Changes, mapIds } from './mergeable-stamps';
import { isPhotoIn, photoCells, placePhoto } from './photo-places';
import { hasRecipe } from './recently-deleted';
import { MOCK_ID_PREFIX } from './synced-data';

/**
 * The photos in the cloud (decision 0034). `recipePhotos` has a row for each photo that was
 * uploaded, whose id is the photo's, and it syncs. A recipe shows the one that was picked last.
 * The others have the date when they were replaced, and can be recovered for 30 days.
 * They are really deleted after 37, so that a recovery made offline can arrive.
 *
 * Nothing is lost when two devices pick a photo at once, as each one has its row. And a deleted
 * row still has its id, which tells the room which photo to delete.
 *
 * Only the photos of the space count, which is why most of this asks for its `spaceId`
 * (`SyncAccess`): a device that changes spaces keeps the rows of the one before, and those photos
 * aren't in the new one until someone uploads them there (`photo-places.ts`).
 *
 * `photoUri` is this device's own copy, and never syncs. If the space doesn't have that photo, it
 * may be only here, so whatever takes its place in `photoUri` must remember it (`photosWaiting`),
 * also if a later one of another device is shown.
 */

const TABLE = 'recipePhotos';
const WAITING = 'photosWaiting';

type SpaceId = string | undefined;
type Row = Readonly<{ pickedAt: number; replacedAt: number | null }>;
type Photo = Row & Readonly<{ id: string; recipeId: string }>;

/**
 * Some rows of photos. When it was picked can't be much later than when that was written, which the
 * server checks: a date that makes no sense would win for ever. Every device reads the same one.
 */
function readPhotos(store: AppStore, ids: readonly string[]): Photo[] {
  const table = allCells(store, { [TABLE]: Object.fromEntries(ids.map((id) => [id, true])) })[
    TABLE
  ];
  return ids.flatMap((id) => {
    const { recipeId, pickedAt, replacedAt } = store.getRow(TABLE, id);
    const [, writtenAt = ''] = table?.[id]?.pickedAt ?? [];
    return recipeId === undefined || pickedAt === undefined || replacedAt === undefined
      ? []
      : [
          {
            ...{ id, recipeId, replacedAt },
            pickedAt:
              writtenAt === '' ? pickedAt : Math.min(pickedAt, msOf(writtenAt) + MAX_AHEAD_MS),
          },
        ];
  });
}

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string): Map<string, Item[]> {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const group = groups.get(keyOf(item)) ?? [];
    group.push(item);
    groups.set(keyOf(item), group);
  }
  return groups;
}

const lastPickedFirst = (a: Photo, b: Photo) => b.pickedAt - a.pickedAt || (a.id < b.id ? -1 : 1);

/** The photos of a recipe that are in any space, or were. */
const allPhotosOf = (store: AppStore, recipeId: string): Photo[] =>
  readPhotos(
    store,
    store.getRowIds(TABLE).filter((id) => store.getCell(TABLE, id, 'recipeId') === recipeId),
  );

/** Those in the space, the last one picked first: the same order on every device. */
const photosOf = (
  store: AppStore,
  recipeId: string,
  spaceId: SpaceId,
  all: readonly Photo[] = allPhotosOf(store, recipeId),
): Photo[] => all.filter(({ id }) => isPhotoIn(store, id, spaceId)).sort(lastPickedFirst);

const isCurrent = ({ replacedAt }: Row) => replacedAt === null;

/** Changes cells of a photo's row at `now`, the server's clock, whatever this device's says. */
function writeAt(store: AppStore, photoId: string, row: Partial<Photo>, now: number): void {
  const cells = photoCells(store, photoId);
  const stamped = mapIds({ ...row }, (value, id): Cells[string] => [
    value,
    timeJustAfter(cells?.[id]?.[1] ?? '', now),
  ]);
  // With an older time the date of the photo would be cut to that one (`readPhotos`), and lose.
  applyServerStamped(store, { [TABLE]: { [photoId]: stamped } });
}

/**
 * The date of a photo that the person picks now, for `photoPickedAt`. `now` is this device's clock.
 * It is later than that of any photo of the recipe that is here, so a clock that is behind doesn't
 * make the person lose what they just did.
 */
export const dateOfPick = (store: AppStore, recipeId: string, now: number): number =>
  Math.max(now, ...allPhotosOf(store, recipeId).map(({ pickedAt }) => pickedAt + 1));

/** When the photo in `photoUri` was picked. Without `photoPickedAt`, the time of the change says it. */
function pickDateOf(store: AppStore, recipeId: string): number {
  const saved = store.getCell('recipes', recipeId, 'photoPickedAt') ?? 0;
  if (saved > 0) {
    return saved;
  }
  const [, time = ''] =
    allCells(store, { recipes: { [recipeId]: true } }).recipes?.[recipeId]?.photoUri ?? [];
  return time === '' ? 0 : msOf(time);
}

/** The date of the photo that a recipe has on this device, for a backup. */
export function photoDateOf(store: AppStore, recipeId: string): number {
  const id = photoIdOf(store.getCell('recipes', recipeId, 'photoUri') ?? '');
  const [photo] = id === undefined ? [] : readPhotos(store, [id]);
  return photo?.pickedAt ?? pickDateOf(store, recipeId);
}

/** `date`, or the latest that a pick can have at `now` by the server's clock. */
const capDate = (store: AppStore, recipeId: string, date: number, now: number): number =>
  date > now ? Math.min(date, dateOfPick(store, recipeId, now)) : date;

function capPickDate(store: AppStore, recipeId: string, now: number): void {
  const saved = store.getCell('recipes', recipeId, 'photoPickedAt') ?? 0;
  const date = capDate(store, recipeId, saved, now);
  if (date !== saved) {
    store.setCell('recipes', recipeId, 'photoPickedAt', date);
  }
}

/**
 * Corrects the dates from the future, of a clock that was ahead, as soon as the server's (`now`) is
 * known. Otherwise a photo that waits to go up would win over what happens until then.
 */
export function capPickDates(store: AppStore, now: number): void {
  store.transaction(() => store.getRowIds('recipes').forEach((id) => capPickDate(store, id, now)));
}

/**
 * Whether the photo that replaced this one is in another space, and not in this one. Then this one
 * is the recipe's here, or the recipe would have none. Not if the person took the photo away.
 */
const isReplacedElsewhere = (
  store: AppStore,
  photo: Photo,
  spaceId: SpaceId,
  all: readonly Photo[] = allPhotosOf(store, photo.recipeId),
): boolean =>
  !isCurrent(photo) &&
  all.some((other) => isCurrent(other) && !isPhotoIn(store, other.id, spaceId));

type LocalPhoto = Row & Readonly<{ photoUri: string }>;

/**
 * The photo of a recipe in this device, if the space doesn't have it. `now` is the server's clock
 * for a photo that is sent.
 *
 * It may have the row of another space, which says when it was picked. Undefined if that one was
 * deleted.
 */
function localPhoto(
  store: AppStore,
  recipeId: string,
  spaceId: SpaceId,
  now: number,
  all?: readonly Photo[],
): LocalPhoto | undefined {
  const photoUri = store.getCell('recipes', recipeId, 'photoUri') ?? '';
  const id = photoIdOf(photoUri);
  if (photoUri === '' || (id !== undefined && isPhotoIn(store, id, spaceId))) {
    return undefined;
  }
  const [row] = id === undefined ? [] : readPhotos(store, [id]);
  if (row !== undefined) {
    const isBack = isReplacedElsewhere(store, row, spaceId, all);
    return { photoUri, pickedAt: row.pickedAt, replacedAt: isBack ? null : row.replacedAt };
  }
  return id !== undefined && photoCells(store, id) !== undefined
    ? undefined
    : {
        photoUri,
        pickedAt: capDate(store, recipeId, pickDateOf(store, recipeId), now),
        replacedAt: null,
      };
}

export type ShownPhoto =
  /** This device's own copy. */
  | Readonly<{ kind: 'local'; photoUri: string }>
  /** One of the cloud that isn't the one in `photoUri`. */
  | Readonly<{ kind: 'remote'; photoId: string }>;

/**
 * The photo that a recipe has, by the last one picked anywhere. Undefined if it has none. Without a
 * space, only this device's own.
 */
export function photoToShow(
  store: AppStore,
  recipeId: string,
  spaceId: string | undefined,
  now = Date.now(),
  all: readonly Photo[] = allPhotosOf(store, recipeId),
): ShownPhoto | undefined {
  const local = localPhoto(store, recipeId, spaceId, now, all);
  const current = photosOf(store, recipeId, spaceId, all).find(isCurrent);
  if (local && isCurrent(local) && (current === undefined || local.pickedAt > current.pickedAt)) {
    return { kind: 'local', photoUri: local.photoUri };
  }
  if (current === undefined) {
    return undefined;
  }
  const photoUri = store.getCell('recipes', recipeId, 'photoUri') ?? '';
  return photoIdOf(photoUri) === current.id
    ? { kind: 'local', photoUri }
    : { kind: 'remote', photoId: current.id };
}

export type CloudPhotoOfRecipe = Readonly<{
  /** As `photoToShow` says. */
  shown?: ShownPhoto;
  /** Its photos that nobody replaced, of any space, the last one picked first. */
  current: readonly string[];
}>;

/**
 * What `photoToShow` says of every recipe that has rows of photos, by its id, reading them once: for
 * a list, asking for each recipe would read all the rows each time. One that isn't here has only
 * what its `photoUri` says.
 */
export function photosToShow(
  store: AppStore,
  spaceId: string | undefined,
  now = Date.now(),
): ReadonlyMap<string, CloudPhotoOfRecipe> {
  const photos = readPhotos(store, store.getRowIds(TABLE));
  const byRecipe = [...groupBy(photos, ({ recipeId }) => recipeId)].filter(([recipeId]) =>
    store.hasRow('recipes', recipeId),
  );
  return new Map(
    byRecipe.map(([recipeId, all]) => [
      recipeId,
      {
        shown: photoToShow(store, recipeId, spaceId, now, all),
        current: all
          .filter(isCurrent)
          .sort(lastPickedFirst)
          .map(({ id }) => id),
      },
    ]),
  );
}

/**
 * Makes a downloaded photo this device's own copy, in `photoUri`, so it goes in a backup, stays after
 * leaving the space and goes to the next one. Changes nothing if it isn't the one shown. One in
 * `photoUri` that the space doesn't have yet waits to go up as a replaced one.
 */
export function keepDownloaded(
  store: AppStore,
  recipeId: string,
  { photoId, photoUri }: Readonly<{ photoId: string; photoUri: string }>,
  spaceId: string,
): void {
  const shown = photoToShow(store, recipeId, spaceId);
  const own = store.getCell('recipes', recipeId, 'photoUri') ?? '';
  const ownId = photoIdOf(own);
  // A link: it could never go up, so nothing would remember it.
  const isLink = own !== '' && ownId === undefined;
  if (shown?.kind === 'remote' && shown.photoId === photoId && !isLink) {
    const photoPickedAt = store.getCell(TABLE, photoId, 'pickedAt') ?? 0;
    store.transaction(() =>
      rememberUnsent(store, recipeId, { spaceId, shownUri: photoUri, now: Date.now() }, () => {
        store.setPartialRow('recipes', recipeId, { photoUri, photoPickedAt });
      }),
    );
  }
}

export type PhotoToSend = Readonly<{
  photoId: string;
  recipeId: string;
  photoUri: string;
  pickedAt: number;
}>;

/**
 * The photos of this device that the space doesn't have, the last one picked first. Also one that
 * isn't shown, as another device picked a later one: it goes up as already replaced, so it can be
 * recovered. Those of a space that the device left are sent again to the new one.
 * And those of recently deleted recipes, the last ones: another device may recover the recipe.
 * `now` is the server's clock.
 */
export function photosToSend(store: AppStore, spaceId: string, now: number): PhotoToSend[] {
  const current = store
    .getRowIds('recipes')
    .filter((id) => !id.startsWith(MOCK_ID_PREFIX))
    .flatMap((recipeId) => {
      const { photoUri = '', pickedAt = 0 } = localPhoto(store, recipeId, spaceId, now) ?? {};
      const photoId = photoIdOf(photoUri);
      return photoId === undefined ? [] : [{ photoId, recipeId, photoUri, pickedAt }];
    });
  const isCurrentHere = new Set(current.map(({ photoId }) => photoId));
  const waiting = Object.entries(store.getTable(WAITING)).flatMap(
    ([photoId, { recipeId = '', photoUri = '', pickedAt = 0 }]) =>
      store.hasRow('recipes', recipeId) &&
      !isCurrentHere.has(photoId) &&
      !isPhotoIn(store, photoId, spaceId)
        ? [{ photoId, recipeId, photoUri, pickedAt: Math.min(pickedAt, now) }]
        : [],
  );
  return [...current, ...waiting].sort(
    (a, b) =>
      Number(hasRecipe(store, b.recipeId)) - Number(hasRecipe(store, a.recipeId)) ||
      b.pickedAt - a.pickedAt,
  );
}

/**
 * Changes the photo of a recipe with `change`, and remembers the one that it leaves behind if the space
 * doesn't have it: this device may have the only copy, so its file stays and it still goes up, as a
 * replaced one. Out of a space only if the person was seeing another one (`shownUri`), as then they
 * didn't choose to lose it.
 */
export function rememberUnsent(
  store: AppStore,
  recipeId: string,
  { spaceId, shownUri, now }: Readonly<{ spaceId: SpaceId; shownUri: string; now: number }>,
  change: () => void,
): void {
  const before = localPhoto(store, recipeId, spaceId, now);
  change();
  const { photoUri, photoPickedAt } = store.getRow('recipes', recipeId);
  const photoId = photoIdOf(before?.photoUri ?? '');
  if (
    before === undefined ||
    photoId === undefined ||
    before.photoUri === photoUri ||
    (spaceId === undefined && before.photoUri === shownUri) ||
    recipeId.startsWith(MOCK_ID_PREFIX)
  ) {
    return;
  }
  // Never as late as the one that took its place, whatever the clock says.
  const pickedAt = photoPickedAt ? Math.min(before.pickedAt, photoPickedAt - 1) : before.pickedAt;
  store.setRow(WAITING, photoId, { recipeId, photoUri: before.photoUri, pickedAt });
}

/**
 * Tells the other devices of a photo. **Only once the server has said that it has it** (204), and
 * at once then: a photo without its row is deleted after a while. `spaceId` is that of the token it
 * was sent with, and `now` is the server's clock.
 *
 * It is told even if the recipe is no longer there: the row goes with the recipe (`deletion-rule.ts`),
 * and so the room knows that it can delete the photo. If the person took the photo away meanwhile,
 * it can still be recovered.
 */
export function photoSent(
  store: AppStore,
  { photoId, recipeId, pickedAt }: Omit<PhotoToSend, 'photoUri'>,
  spaceId: string,
  now: number,
): void {
  const own = store.getCell('recipes', recipeId, 'photoUri');
  // Also if another device picked one since: this one must not come back over it.
  const isLeftBehind = store.hasRow(WAITING, photoId) && photoIdOf(own ?? '') !== photoId;
  const isRemoved = own === '' || isLeftBehind;
  const [known] = readPhotos(store, [photoId]); // From another space, or it was already told.
  store.transaction(() => {
    if (photoCells(store, photoId) === undefined) {
      const replacedAt = isRemoved ? now : null;
      writeAt(store, photoId, { recipeId, pickedAt, replacedAt }, now);
    } else if (known !== undefined && !isPhotoIn(store, photoId, spaceId)) {
      const isBack = !isRemoved && isReplacedElsewhere(store, known, spaceId);
      const replacedAt = isBack ? null : (known.replacedAt ?? (isRemoved ? now : null));
      // All of it again: in the space of before, someone may delete it with an older time.
      const row = { recipeId: known.recipeId, pickedAt: known.pickedAt, replacedAt };
      writeAt(store, photoId, row, now);
    }
    placePhoto(store, photoId, spaceId);
    store.delRow(WAITING, photoId);
  });
  settlePhotos(store, spaceId);
}

/**
 * The person left the recipe without a photo. Those of the cloud can be recovered, as if another
 * one had replaced them. Never call it only because `photoUri` is empty: on a device that hasn't
 * downloaded the photo, it always is.
 */
export function removePhotos(store: AppStore, recipeId: string, now: number): void {
  for (const { id } of allPhotosOf(store, recipeId).filter(isCurrent)) {
    writeAt(store, id, { replacedAt: now }, now);
  }
}

/**
 * Makes a replaced photo the recipe's again, also over one that waits to go up. Returns false if the
 * space doesn't have it, or it wasn't replaced. `now` is the server's clock.
 */
export function recoverPhoto(
  store: AppStore,
  photoId: string,
  spaceId: string,
  now: number,
): boolean {
  const { recipeId, replacedAt } = store.getRow(TABLE, photoId);
  if (
    recipeId === undefined ||
    !replacedAt ||
    !isPhotoIn(store, photoId, spaceId) ||
    !hasRecipe(store, recipeId)
  ) {
    return false;
  }
  capPickDate(store, recipeId, now);
  const others = [
    ...photosOf(store, recipeId, spaceId),
    ...[localPhoto(store, recipeId, spaceId, now) ?? []].flat(),
  ];
  const pickedAt = Math.max(now, ...others.map((other) => other.pickedAt + 1));
  writeAt(store, photoId, { pickedAt, replacedAt: null }, now);
  settlePhotos(store, spaceId);
  return true;
}

const isPlacedCurrent = (store: AppStore, id: string, spaceId: SpaceId) =>
  store.getCell(TABLE, id, 'replacedAt') === null && isPhotoIn(store, id, spaceId);

/**
 * Leaves each recipe with one current photo in the space, the last one picked. Call it after
 * anything arrives from other devices.
 *
 * The date of the others is when the later one came, or when they did if that was after, and not
 * now. Their change also has the time just after that, instead of that of now. So it never wins
 * over someone who has seen the later one and recovers another, whenever this device finds out.
 */
export function settlePhotos(store: AppStore, spaceId: string | undefined): void {
  const changes: Record<string, Cells> = {};
  const current = store.getRowIds(TABLE).filter((id) => isPlacedCurrent(store, id, spaceId));
  for (const photos of groupBy(readPhotos(store, current), ({ recipeId }) => recipeId).values()) {
    const [shown, ...replaced] = photos.sort(lastPickedFirst);
    if (shown === undefined || replaced.length === 0) {
      continue;
    }
    const shownSince = photoCells(store, shown.id)?.pickedAt?.[1] ?? '';
    for (const { id } of replaced) {
      const currentSince = photoCells(store, id)?.replacedAt?.[1] ?? '';
      const since = shownSince > currentSince ? shownSince : currentSince;
      changes[id] = { replacedAt: [msOf(since), timeJustAfter(since)] };
    }
  }
  applyServerStamped(store, Object.keys(changes).length > 0 ? { [TABLE]: changes } : {});
}

export type ReplacedPhoto = Readonly<{ id: string; recipeId: string; replacedAt: number }>;

/** The photos of the space that were replaced, the last one first, also those in the days that no text promises. */
export function replacedPhotos(store: AppStore, spaceId: string | undefined): ReplacedPhoto[] {
  return Object.entries(store.getTable(TABLE))
    .flatMap(([id, { recipeId, replacedAt }]) =>
      replacedAt === null || !isPhotoIn(store, id, spaceId) ? [] : [{ id, recipeId, replacedAt }],
    )
    .sort((a, b) => b.replacedAt - a.replacedAt || (a.id < b.id ? -1 : 1));
}

/** `replacedPhotos` of each recipe, by its id. */
export const replacedByRecipe = (
  store: AppStore,
  spaceId: string | undefined,
): ReadonlyMap<string, readonly ReplacedPhoto[]> =>
  groupBy(replacedPhotos(store, spaceId), ({ recipeId }) => recipeId);

/** Those of `replacedPhotos` to offer: the ones whose 30 days aren't over. `recoverPhoto` takes any, as it may arrive late. */
export const photosToRecover = (photos: readonly ReplacedPhoto[], now: number): ReplacedPhoto[] =>
  photos.filter(({ replacedAt }) => daysLeft(replacedAt, now) !== 0);

/**
 * Deletes for good some photos that were replaced, on every device. Merge it, as if it came from
 * another one. It has the time of when each was replaced, never that of now, as in
 * `deleteMarkedRecipes`. Changes nothing itself, and leaves out those that are current.
 */
export function deleteReplacedPhotos(store: AppStore, photoIds: readonly string[]): Changes {
  const rows = allCells(store, { [TABLE]: Object.fromEntries(photoIds.map((id) => [id, true])) });
  return {
    [TABLE]: mapIds(rows[TABLE] ?? {}, (cells) => {
      const [replacedAt, time] = cells.replacedAt ?? [];
      const left = mapIds(cells, (stamp) => (stamp[0] === undefined ? undefined : stamp));
      return replacedAt && time ? deleteRest(left, time) : undefined;
    }),
  };
}
