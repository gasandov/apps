import { photoIdOf } from '@/lib/photo-files';

import { msOf, timeJustAfter } from './change-times';
import type { AppStore } from './create-store';
import { deleteRest } from './deletion-rule';
import { allCells, applyStamped, type Cells, type Changes, mapIds } from './mergeable-stamps';
import { hasRecipe } from './recently-deleted';
import { MOCK_ID_PREFIX } from './synced-data';

/**
 * The photos in the cloud (decision 0034). `recipePhotos` has a row for each photo that was
 * uploaded, whose id is the photo's, and it syncs. A recipe shows the one that was picked last.
 * The others have the date when they were replaced, and can be recovered for 30 days.
 *
 * Nothing is lost when two devices pick a photo at once, as each one has its row. And a deleted
 * row still has its id, which tells the room which photo to delete.
 *
 * `photoUri` is this device's own copy, and never syncs. If its id has no row, deleted ones
 * included, the photo hasn't been uploaded: it is only here, so nothing may take its place in
 * `photoUri` before it is, even if a later one is shown.
 */

const TABLE = 'recipePhotos';

type Photo = Readonly<{ id: string; pickedAt: number; replacedAt: number | null }>;

/**
 * All the photos of each recipe in the cloud, the last one picked first. Every device gives the
 * same order.
 */
function photosByRecipe(store: AppStore): ReadonlyMap<string, readonly Photo[]> {
  const photos = new Map<string, Photo[]>();
  for (const [id, { recipeId, ...photo }] of Object.entries(store.getTable(TABLE))) {
    const others = photos.get(recipeId) ?? [];
    others.push({ id, ...photo });
    photos.set(recipeId, others);
  }
  photos.forEach((ofRecipe) =>
    ofRecipe.sort((a, b) => b.pickedAt - a.pickedAt || (a.id < b.id ? -1 : 1)),
  );
  return photos;
}

const photosOf = (store: AppStore, recipeId: string) => photosByRecipe(store).get(recipeId) ?? [];

const isCurrent = ({ replacedAt }: Photo) => replacedAt === null;

/** The cells of a photo's row with their times. Undefined if it never had one; deleted ones do. */
const cellsOf = (store: AppStore, photoId: string) =>
  allCells(store, { [TABLE]: { [photoId]: true } })[TABLE]?.[photoId];

const wasSent = (store: AppStore, photoId: string) =>
  store.hasRow(TABLE, photoId) || cellsOf(store, photoId) !== undefined;

/** A photo of this device that has no row. */
type LocalPhoto = Readonly<{ photoUri: string; pickedAt: number }>;

/**
 * The photo of a recipe that is only on this device, if there is one. `now` is the server's clock
 * for a photo that is sent.
 *
 * Its date is that of the change of `photoUri`, by this device's clock, which may be wrong. It
 * is never later than `now`, so a clock that is ahead doesn't make it win over the photos to come.
 * And it is always later than those that were here when it was picked, so a clock that is behind
 * doesn't make the person lose what they just did.
 */
function localPhoto(
  store: AppStore,
  recipeId: string,
  photos: readonly Photo[],
  now: number,
): LocalPhoto | undefined {
  const photoUri = store.getCell('recipes', recipeId, 'photoUri') ?? '';
  const id = photoIdOf(photoUri);
  if (photoUri === '' || (id !== undefined && wasSent(store, id))) {
    return undefined;
  }
  const [, pickTime = ''] =
    allCells(store, { recipes: { [recipeId]: true } }).recipes?.[recipeId]?.photoUri ?? [];
  const picked = pickTime === '' ? 0 : Math.min(msOf(pickTime), now);
  // A clock that went back gives a time just after that of the last photo that was here, so one of
  // that same instant was also before.
  const before = photos.filter(
    ({ id: otherId, pickedAt }) =>
      pickedAt === picked || (cellsOf(store, otherId)?.pickedAt?.[1] ?? '') < pickTime,
  );
  return {
    photoUri,
    pickedAt: Math.max(picked, ...before.map(({ pickedAt }) => pickedAt + 1)),
  };
}

export type ShownPhoto =
  /** This device's own copy. */
  | Readonly<{ kind: 'local'; photoUri: string }>
  /** One of the cloud that isn't the one in `photoUri`. */
  | Readonly<{ kind: 'remote'; photoId: string }>;

/** The photo that a recipe has, by the last one picked anywhere. Undefined if it has none. */
export function photoToShow(
  store: AppStore,
  recipeId: string,
  now = Date.now(),
): ShownPhoto | undefined {
  const photos = photosOf(store, recipeId);
  const local = localPhoto(store, recipeId, photos, now);
  const current = photos.find(isCurrent);
  if (local !== undefined && (current === undefined || local.pickedAt > current.pickedAt)) {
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

export type PhotoToSend = Readonly<{
  photoId: string;
  recipeId: string;
  photoUri: string;
  pickedAt: number;
}>;

/**
 * The photos that are only on this device, the last one picked first. Also one that isn't shown,
 * as another device picked a later one: it goes up as already replaced, so it can be recovered.
 * And those of recently deleted recipes, the last ones: another device may recover the recipe.
 * `now` is the server's clock.
 */
export function photosToSend(store: AppStore, now: number): PhotoToSend[] {
  const photos = photosByRecipe(store);
  return store
    .getRowIds('recipes')
    .filter((id) => !id.startsWith(MOCK_ID_PREFIX))
    .flatMap((recipeId) => {
      const photo = localPhoto(store, recipeId, photos.get(recipeId) ?? [], now);
      const photoId = photo && photoIdOf(photo.photoUri);
      return photo && photoId !== undefined ? [{ ...photo, photoId, recipeId }] : [];
    })
    .sort(
      (a, b) =>
        Number(hasRecipe(store, b.recipeId)) - Number(hasRecipe(store, a.recipeId)) ||
        b.pickedAt - a.pickedAt,
    );
}

/**
 * Tells the other devices of a photo. **Only once the server has said that it has it** (204), and
 * at once then: a photo without its row is deleted after a while. `now` is the server's clock.
 *
 * It is told even if the recipe is no longer there: the row goes with the recipe (`deletion-rule.ts`),
 * and so the room knows that it can delete the photo. If the person took the photo away meanwhile,
 * it can still be recovered.
 */
export function photoSent(
  store: AppStore,
  { photoId, recipeId, pickedAt }: Omit<PhotoToSend, 'photoUri'>,
  now: number,
): void {
  if (wasSent(store, photoId)) {
    return; // Told before, or even deleted since.
  }
  const isRemoved = store.getCell('recipes', recipeId, 'photoUri') === '';
  store.transaction(() => {
    store.setRow(TABLE, photoId, { recipeId, pickedAt, replacedAt: isRemoved ? now : null });
  });
  settlePhotos(store);
}

/**
 * The person left the recipe without a photo. Those of the cloud can be recovered, as if another
 * one had replaced them. Never call it only because `photoUri` is empty: on a device that hasn't
 * downloaded the photo, it always is.
 */
export function removePhotos(store: AppStore, recipeId: string, now: number): void {
  store.transaction(() => {
    for (const { id } of photosOf(store, recipeId).filter(isCurrent)) {
      store.setCell(TABLE, id, 'replacedAt', now);
    }
  });
}

/** Makes a replaced photo the recipe's again. Returns false if it isn't there, or wasn't replaced. */
export function recoverPhoto(store: AppStore, photoId: string, now: number): boolean {
  const { recipeId, replacedAt } = store.getRow(TABLE, photoId);
  if (recipeId === undefined || !replacedAt || !hasRecipe(store, recipeId)) {
    return false;
  }
  const [last] = photosOf(store, recipeId);
  store.transaction(() => {
    const pickedAt = Math.max(now, (last?.pickedAt ?? 0) + 1);
    store.setPartialRow(TABLE, photoId, { pickedAt, replacedAt: null });
  });
  settlePhotos(store);
  return true;
}

/**
 * Leaves each recipe with one current photo, the last one picked. Call it after anything arrives
 * from other devices.
 *
 * The date of the others is when the later one came, or when they did if that was after, and not
 * now. Their change also has the time just after that, instead of that of now. So it never wins
 * over someone who has seen the later one and recovers another, whenever this device finds out.
 */
export function settlePhotos(store: AppStore): void {
  const changes: Record<string, Cells> = {};
  for (const photos of photosByRecipe(store).values()) {
    const [shown, ...replaced] = photos.filter(isCurrent);
    if (shown === undefined || replaced.length === 0) {
      continue;
    }
    const shownSince = cellsOf(store, shown.id)?.pickedAt?.[1] ?? '';
    for (const { id } of replaced) {
      const currentSince = cellsOf(store, id)?.replacedAt?.[1] ?? '';
      const since = shownSince > currentSince ? shownSince : currentSince;
      changes[id] = { replacedAt: [msOf(since), timeJustAfter(since)] };
    }
  }
  applyStamped(store, Object.keys(changes).length > 0 ? { [TABLE]: changes } : {});
}

export type ReplacedPhoto = Readonly<{ id: string; recipeId: string; replacedAt: number }>;

/** The photos that can be recovered, the last one replaced first. */
export function replacedPhotos(store: AppStore): ReplacedPhoto[] {
  return Object.entries(store.getTable(TABLE))
    .flatMap(([id, { recipeId, replacedAt }]) =>
      replacedAt === null ? [] : [{ id, recipeId, replacedAt }],
    )
    .sort((a, b) => b.replacedAt - a.replacedAt || (a.id < b.id ? -1 : 1));
}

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
