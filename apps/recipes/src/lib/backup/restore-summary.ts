import type { AppStore } from '@/store/create-store';

import type { BackupData } from './backup-json';
import { changesToRestore } from './restore-changes';
import type { PlannedRecipe, RestoreAction, RestorePlan } from './restore-plan';

/** How many of each a restore has, to tell the person. */
export type RestoreCounts = Readonly<
  Record<RestoreAction, number> & {
    /** Those that end in «Eliminadas recientemente», whatever is done with them. */
    recentlyDeleted: number;
    /** Photos to add, also to recipes that stay as they are. */
    photos: number;
    weeks: number;
    /** Recipes that are already here and would only be marked as favorites. */
    favorites: number;
  }
>;

export type RestoreSummary = Readonly<{
  counts: RestoreCounts;
  /** False if restoring would leave everything as it is. */
  hasChanges: boolean;
  /** Whether it changes something that syncs. Photos don't. */
  reachesOtherDevices: boolean;
}>;

/** What a plan does, in numbers. It changes nothing. */
export function summarizeRestore(
  store: AppStore,
  plan: RestorePlan,
  data: Pick<BackupData, 'createdAt'>,
  now: number,
): RestoreSummary {
  // Without the photos, so all of it syncs.
  const changes = changesToRestore(store, plan, data, new Map(), now);
  const reachesOtherDevices = Object.keys(changes).length > 0;
  const countedAs = ({ action, isRecovered, endsDeleted }: PlannedRecipe) => {
    if (isRecovered) {
      return 'comesBack';
    }
    return endsDeleted && action !== 'deletedSample' ? 'recentlyDeleted' : action;
  };
  const count = (kind: RestoreAction | 'recentlyDeleted') =>
    plan.recipes.filter((recipe) => countedAs(recipe) === kind).length;
  // Written one by one: a new action doesn't compile until it is counted.
  const photos = plan.recipes.filter(({ takesPhoto }) => takesPhoto).length;
  return {
    counts: {
      new: count('new'),
      update: count('update'),
      same: count('same'),
      repaired: count('repaired'),
      newerHere: count('newerHere'),
      comesBack: count('comesBack'),
      deletedSample: count('deletedSample'),
      recentlyDeleted: count('recentlyDeleted'),
      photos,
      weeks: plan.weeks.length,
      favorites: Object.keys(changes.favorites ?? {}).filter((id) => store.hasRow('recipes', id))
        .length,
    },
    hasChanges: photos > 0 || reachesOtherDevices,
    reachesOtherDevices,
  };
}
