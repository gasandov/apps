import { instantOf } from '@/store/change-times';
import type { AppStore } from '@/store/create-store';
import { allCells } from '@/store/mergeable-stamps';
import { needsFirstDownload, type Relay } from '@/store/relay';
import { SAMPLE_ID_PREFIX, SAMPLE_STAMP_TIME } from '@/store/sample-recipes';

/** A recipe with changes made here that are lost, as it was deleted on another device (decision 0024). */
export type LostRecipe = Readonly<{ id: string; title: string }>;

/** Everything done in the app has a time after this one. The samples have it on every device. */
const AFTER_SAMPLES = instantOf(SAMPLE_STAMP_TIME + 1);

/**
 * The recipes that the relay is about to delete from the saved store although
 * something here is newer than their deletion. `deletedRecipes` says when each
 * was deleted (see `CheckedRows`). Call it just before copying from the relay,
 * while the recipes and their titles are still here.
 *
 * It looks at the saved store, not at what is left in the relay: another device
 * may have finished the deletion first, and then nothing is left there. What was
 * deleted on this device isn't in the store, so it is never one of them.
 *
 * On the first sync the others have seen nothing of this device, so a sample
 * counts too if it was edited, is a favorite or is planned, whenever that was.
 */
export function findLostRecipes(
  store: AppStore,
  relay: Relay,
  deletedRecipes: ReadonlyMap<string, string>,
): LostRecipe[] {
  const ids = [...deletedRecipes.keys()].filter((id) => store.hasRow('recipes', id));
  if (ids.length === 0) {
    return [];
  }
  const { recipes = {} } = allCells(store, {
    recipes: Object.fromEntries(ids.map((id) => [id, true])),
  });
  const isNew = needsFirstDownload(relay);
  const isPlanned = (id: string) =>
    store
      .getRowIds('menuItems')
      .some((rowId) => store.getCell('menuItems', rowId, 'recipeId') === id);
  return ids
    .filter((id) => {
      const hasNewerThan = (limit: string) =>
        Object.values(recipes[id] ?? {}).some((stamp) => (stamp?.[1] ?? '') > limit);
      return (
        hasNewerThan(deletedRecipes.get(id) ?? '') ||
        (isNew &&
          id.startsWith(SAMPLE_ID_PREFIX) &&
          (hasNewerThan(AFTER_SAMPLES) || store.hasRow('favorites', id) || isPlanned(id)))
      );
    })
    .map((id) => ({ id, title: store.getCell('recipes', id, 'title') ?? '' }));
}
