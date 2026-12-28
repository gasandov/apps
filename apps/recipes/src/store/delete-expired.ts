import type { KeyValueStorage } from '@/lib/chef/device-id';

import type { AppStore } from './create-store';
import {
  type ClockReading,
  clockToText,
  expiredRecipes,
  lookAtClock,
  parseClock,
} from './deletion-clock';
import { deleteMarkedRecipes } from './deletion-rule';
import type { DeviceStorage } from './device-storage';
import { mergeChanges } from './mergeable-content';
import { deletedRecipesFromTable, hasRecipe } from './recently-deleted';

export const DELETION_CLOCK_KEY = 'recipes.deletionClock';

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

/**
 * Looks at the clock, and deletes for good the recipes whose 60 days are over (see
 * `deletion-clock.ts`). Returns the ids of those deleted. Never rejects: it is tried again another time.
 */
export async function deleteExpired({
  store,
  storage,
  memory,
  readClock,
}: ExpiryOptions): Promise<readonly string[]> {
  try {
    if (!isTimeToLook(store, memory, readClock())) {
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
    const marks = deletedRecipesFromTable(store.getTable('recipes'));
    const clock = lookAtClock(parseClock(memory.getItem(DELETION_CLOCK_KEY)), marks, reading);
    memory.setItem(DELETION_CLOCK_KEY, clockToText(clock));
    const expired = expiredRecipes(clock);
    if (expired.length > 0) {
      await deleteForGood(store, storage, expired);
    }
    // A merge may have recovered one while others were deleted.
    return expired.filter((id) => !store.hasRow('recipes', id));
  } catch (error) {
    console.error('The recently deleted recipes could not be checked', error);
    return [];
  }
}

function isTimeToLook(
  store: AppStore,
  memory: KeyValueStorage,
  reading: ClockReading | undefined,
): boolean {
  if (reading === undefined) {
    return false;
  }
  const marks = deletedRecipesFromTable(store.getTable('recipes'));
  const isServer = reading.space !== undefined;
  if (marks.length === 0 && !isServer) {
    return false;
  }
  const { last, hasSynced, seen } = parseClock(memory.getItem(DELETION_CLOCK_KEY));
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
