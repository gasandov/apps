import type { StorageStatus } from './device-storage';
import { SAMPLE_ID_PREFIX } from './sample-recipes';
import { MOCK_ID_PREFIX } from './synced-data';

/** With this many recipes of their own, the user has something to lose. */
const RECIPES_BEFORE_NOTICE = 3;

/**
 * How many of these recipes the user added. Samples don't count, even edited,
 * nor do development mocks. Deleted recipes have no id left to count.
 */
export function countOwnRecipes(recipeIds: readonly string[]): number {
  return recipeIds.filter(
    (id) => !id.startsWith(SAMPLE_ID_PREFIX) && !id.startsWith(MOCK_ID_PREFIX),
  ).length;
}

export type StorageNotice = Exclude<StorageStatus, 'ok'> | 'lowSpace' | 'firstRecipes';

type StorageFacts = Readonly<{
  status: StorageStatus;
  /** Space is running out, and the user hasn't been told where they are now. */
  warnLowSpace: boolean;
  ownRecipes: number;
  firstRecipesDismissed: boolean;
}>;

/**
 * The one notice to show, the most urgent first. While saving fails, only that
 * shows: the others say that recipes are kept here, which isn't true then.
 */
export function storageNotice(facts: StorageFacts): StorageNotice | undefined {
  if (facts.status !== 'ok') {
    return facts.status;
  }
  if (facts.warnLowSpace) {
    return 'lowSpace';
  }
  return facts.ownRecipes >= RECIPES_BEFORE_NOTICE && !facts.firstRecipesDismissed
    ? 'firstRecipes'
    : undefined;
}

type NoticeFacts = Readonly<{
  storage?: StorageNotice;
  /** Sync needs the person, who hasn't been told where they are now. */
  hasSyncProblem: boolean;
  hasLostRecipes: boolean;
  /** Photos of this device stay only here, and the person hasn't been told. */
  hasPhotosFull?: boolean;
}>;

/**
 * Only one notice shows at a time, or they would cover a small phone. The others wait for it to be
 * dismissed or solved. First, what loses changes right now. Then the recipes that were lost: nothing
 * else says it, and it is there as soon as the app opens, while a sync problem takes some seconds
 * and would take its place under the person's finger. Then that problem, which Ajustes says too.
 * And last, what may happen or is good to know.
 */
export function firstNotice({
  storage,
  hasSyncProblem,
  hasLostRecipes,
  hasPhotosFull = false,
}: NoticeFacts): 'storage' | 'syncProblem' | 'lostRecipes' | 'photosFull' | undefined {
  if (storage !== undefined && storage !== 'lowSpace' && storage !== 'firstRecipes') {
    return 'storage';
  }
  if (hasLostRecipes) {
    return 'lostRecipes';
  }
  if (hasSyncProblem) {
    return 'syncProblem';
  }
  if (storage !== undefined) {
    return 'storage';
  }
  return hasPhotosFull ? 'photosFull' : undefined;
}
