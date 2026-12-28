import { instantOf } from '@/store/change-times';
import type { AppStore } from '@/store/create-store';
import { allCells } from '@/store/mergeable-stamps';
import { hasRecipe } from '@/store/recently-deleted';
import { needsFirstDownload, type Relay } from '@/store/relay';
import { SAMPLE_ID_PREFIX, SAMPLE_STAMP_TIME } from '@/store/sample-recipes';

/**
 * A recipe with changes made here that was deleted on another device (decision 0024). It is
 * lost only if it was deleted for good: until then it can be recovered, changes included.
 */
export type LostRecipe = Readonly<{ id: string; title: string }>;

/** Everything done in the app has a time after this one. The samples have it on every device. */
const AFTER_SAMPLES = instantOf(SAMPLE_STAMP_TIME + 1);

/** When each recipe that is recently deleted in the relay was marked. */
function recentDeletions(relay: Relay): ReadonlyMap<string, string> {
  const marked = relay
    .getRowIds('recipes')
    .filter((id) => Boolean(relay.getCell('recipes', id, 'deletedAt')));
  if (marked.length === 0) {
    return new Map();
  }
  const { recipes = {} } = allCells(relay, {
    recipes: Object.fromEntries(marked.map((id) => [id, true])),
  });
  return new Map(marked.map((id) => [id, recipes[id]?.deletedAt?.[1] ?? '']));
}

/**
 * The recipes that the relay is about to delete from the saved store, recently or for
 * good, although something here is newer than their deletion. `deletedRecipes` says when
 * each was deleted for good, which is also when it was first marked (see
 * `deleteMarkedRecipes`). Call it just before copying from the relay, while the recipes
 * and their titles are still here.
 *
 * It looks at the saved store, not at what is left in the relay: another device
 * may have finished the deletion first, and then nothing is left there. What was
 * already deleted here, on this device or by others, is never one of them: whoever
 * recovers one here has made a change.
 *
 * On the first sync the others have seen nothing of this device, so a sample
 * counts too if it was edited, is a favorite or is planned, whenever that was.
 */
export function findLostRecipes(
  store: AppStore,
  relay: Relay,
  deletedRecipes: ReadonlyMap<string, string>,
): LostRecipe[] {
  const deletions = new Map([...recentDeletions(relay), ...deletedRecipes]);
  const ids = [...deletions.keys()].filter((id) => hasRecipe(store, id));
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
      const deletedAt = deletions.get(id) ?? '';
      const cells = recipes[id] ?? {};
      if (!deletedRecipes.has(id) && (cells.deletedAt?.[1] ?? '') >= deletedAt) {
        return false; // Recovered here later, so it stays.
      }
      const hasNewerThan = (limit: string) =>
        Object.values(cells).some((stamp) => (stamp?.[1] ?? '') > limit);
      return (
        hasNewerThan(deletedAt) ||
        (isNew &&
          id.startsWith(SAMPLE_ID_PREFIX) &&
          (hasNewerThan(AFTER_SAMPLES) || store.hasRow('favorites', id) || isPlanned(id)))
      );
    })
    .map((id) => ({ id, title: store.getCell('recipes', id, 'title') ?? '' }));
}
