import type { KeyValueStorage } from '@/lib/chef/device-id';

import type { AppStore } from './create-store';
import {
  type ClockReading,
  clockToText,
  DELETE_PHOTO_AFTER_MS,
  expiredRecipes,
  lookAtClock,
  parseClock,
} from './deletion-clock';
import { deleteMarkedRecipes } from './deletion-rule';
import type { DeviceStorage } from './device-storage';
import { mergeChanges } from './mergeable-content';
import { deletedRecipesFromTable, hasRecipe } from './recently-deleted';
import { deleteReplacedPhotos, replacedPhotos } from './recipe-photos';

export const DELETION_CLOCK_KEY = 'recipes.deletionClock';
export const PHOTO_CLOCK_KEY = 'recipes.photoClock';

/** Looking more often than this changes nothing, and each look saves the store. */
export const LOOK_EVERY_MS = 60 * 60_000;

/**
 * Deletes for good, with everything of theirs, those of these recipes that are recently
 * deleted. Their photos go once that is saved.
 */
export async function deleteForGood(
  store: AppStore,
  { merge, save }: Pick<DeviceStorage, 'merge' | 'save'>,
  recipeIds: readonly string[],
): Promise<void> {
  await merge(() =>
    mergeChanges(
      store,
      // Now, and not when it was asked: a merge may have recovered one meanwhile.
      deleteMarkedRecipes(store, recipeIds),
    ),
  );
  // The merge saves by itself, but maybe before it knows which photos have to go.
  await save();
}

/**
 * What became of a recipe that the person asked to delete for good. It may be `recovered`:
 * someone did it on another device meanwhile, and then it stays.
 */
export type DeletionResult = 'deleted' | 'recovered' | 'failed';

/** Deletes for good a recipe that the person chose. Never rejects. */
export async function deleteByHand(
  store: AppStore,
  storage: Pick<DeviceStorage, 'merge' | 'save'>,
  recipeId: string,
): Promise<DeletionResult> {
  try {
    await deleteForGood(store, storage, [recipeId]);
  } catch (error) {
    console.error('A recipe could not be deleted for good', error);
  }
  // Only the store knows: it may have been recovered, or deleted elsewhere, at any moment.
  if (hasRecipe(store, recipeId)) {
    return 'recovered';
  }
  return store.hasRow('recipes', recipeId) ? 'failed' : 'deleted';
}

export type ExpiryOptions = Readonly<{
  store: AppStore;
  storage: Pick<DeviceStorage, 'merge' | 'save'>;
  /** Where this device keeps its count. It must not sync. */
  memory: KeyValueStorage;
  /**
   * The clock to go by, or undefined if now is not the moment. For a device in a space,
   * that is while anything from the others may still be missing. It is asked again just
   * before deleting.
   */
  readClock: () => ClockReading | undefined;
}>;

/** Something that is deleted for good some time after it was marked with a date. */
type Expiring = Readonly<{
  key: string;
  /** How long it is kept; that of a recipe by default. */
  afterMs?: number;
  marks: () => readonly Readonly<{ id: string; deletedAt: number }>[];
  deleteThem: (ids: readonly string[]) => Promise<void>;
  isThere: (id: string) => boolean;
}>;

/** Looks at the clock, and deletes those whose time is over. Returns the ids of those deleted. */
async function expire(
  { storage, memory, readClock }: ExpiryOptions,
  { key, afterMs, marks, deleteThem, isThere }: Expiring,
): Promise<readonly string[]> {
  if (!isTimeToLook(marks(), () => parseClock(memory.getItem(key)), readClock())) {
    return [];
  }
  // Saving also brings what other tabs did, such as recovering one. And if nothing can
  // be saved, what is here may not be all there is.
  if (!(await storage.save())) {
    return [];
  }
  // From here to the deletion nothing waits for an event, so nothing can arrive in between.
  const reading = readClock();
  if (reading === undefined) {
    return [];
  }
  const clock = lookAtClock(parseClock(memory.getItem(key)), marks(), reading);
  memory.setItem(key, clockToText(clock));
  const expired = expiredRecipes(clock, afterMs);
  if (expired.length > 0) {
    await deleteThem(expired);
  }
  // A merge may have recovered one while others were deleted.
  return expired.filter((id) => !isThere(id));
}

/**
 * Looks at the clock, and deletes for good the recipes whose 60 days are over (see
 * `deletion-clock.ts`). Returns the ids of those deleted. Never rejects: it is tried again another time.
 */
export async function deleteExpired(options: ExpiryOptions): Promise<readonly string[]> {
  const { store, storage } = options;
  try {
    return await expire(options, {
      key: DELETION_CLOCK_KEY,
      marks: () => deletedRecipesFromTable(store.getTable('recipes')),
      deleteThem: (ids) => deleteForGood(store, storage, ids),
      isThere: (id) => store.hasRow('recipes', id),
    });
  } catch (error) {
    console.error('The recently deleted recipes could not be checked', error);
    return [];
  }
}

/**
 * The same for the photos that were replaced, whose 30 days are counted in the same way. Their
 * deletion tells the room to delete them from the cloud, so only a device of a space does it: ask it
 * with the server's clock. Nothing calls it yet (task S8.5 of the spec).
 */
export async function deleteExpiredPhotos(options: ExpiryOptions): Promise<readonly string[]> {
  const { store, storage } = options;
  // Of the space whose clock it is: what is said of a photo that isn't there tells nobody anything.
  const marks = () =>
    replacedPhotos(store, options.readClock()?.space).map(({ id, replacedAt }) => ({
      id,
      deletedAt: replacedAt,
    }));
  try {
    if (marks().length === 0) {
      return [];
    }
    return await expire(options, {
      key: PHOTO_CLOCK_KEY,
      afterMs: DELETE_PHOTO_AFTER_MS,
      marks,
      deleteThem: async (ids) => {
        await storage.merge(() => mergeChanges(store, deleteReplacedPhotos(store, ids)));
      },
      isThere: (id) => store.hasRow('recipePhotos', id),
    });
  } catch (error) {
    console.error('The replaced photos could not be checked', error);
    return [];
  }
}

function isTimeToLook(
  marks: ReturnType<Expiring['marks']>,
  readLast: () => ReturnType<typeof parseClock>,
  reading: ClockReading | undefined,
): boolean {
  if (reading === undefined) {
    return false;
  }
  const isServer = reading.space !== undefined;
  if (marks.length === 0 && !isServer) {
    return false;
  }
  const { last, hasSynced, seen } = readLast();
  if (isServer && !hasSynced) {
    return true;
  }
  if (marks.length === 0) {
    return false;
  }
  const isNew = marks.some(({ id, deletedAt }) => seen.get(id)?.deletedAt !== deletedAt);
  return (
    isNew ||
    last === undefined ||
    last.space !== reading.space ||
    Math.abs(reading.now - last.now) >= LOOK_EVERY_MS
  );
}
