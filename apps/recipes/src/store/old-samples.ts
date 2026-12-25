import { type SampleRecipe, sampleRecipes } from '@/i18n/sample-recipes';

import type { AppStore } from './create-store';
import { deleteRecipe, getRecipe, isFavorite, type Recipe } from './recipes';
import { createSampleStore, mergeSample, sampleRecipeId } from './sample-recipes';

/**
 * The samples that the app used to add with random ids. Never add newer ones:
 * devices without them would delete them from all the others.
 */
const OLD_SAMPLE_KEYS = ['tomato-pasta', 'red-rice', 'rice-pudding'];

/** Everything a person can change in a recipe, as text to compare. */
function contentText(recipe: Recipe): string {
  const content = { ...recipe, id: '', createdAt: 0, updatedAt: 0 };
  return JSON.stringify(Object.entries(content).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Whether the store has, or ever had, a recipe with this id. */
function wasEverAdded(store: AppStore, id: string): boolean {
  const [tables] = store.getMergeableCellDiff({ recipes: { [id]: {} } });
  return tables.recipes !== undefined;
}

/** The recipe's dishes in menus and the questions asked about it. */
function linkedRows(store: AppStore, recipeId: string) {
  return (['menuItems', 'recipeMessages'] as const).flatMap((tableId) =>
    store
      .getRowIds(tableId)
      .filter((rowId) => store.getCell(tableId, rowId, 'recipeId') === recipeId)
      .map((rowId) => ({ tableId, rowId })),
  );
}

/** Makes all that points to a recipe point to `newId`, then deletes the recipe. */
function replaceRecipe(store: AppStore, oldId: string, newId: string): void {
  for (const { tableId, rowId } of linkedRows(store, oldId)) {
    store.setCell(tableId, rowId, 'recipeId', newId);
  }
  if (isFavorite(store, oldId) && !isFavorite(store, newId)) {
    store.setRow('favorites', newId, store.getRow('favorites', oldId));
  }
  deleteRecipe(store, oldId);
}

function moveOldSample(store: AppStore, sample: SampleRecipe): void {
  const id = sampleRecipeId(sample.key);
  const original = getRecipe(createSampleStore(sample), id);
  if (original === undefined || wasEverAdded(store, id)) {
    return;
  }
  // More than one if two tabs were open on the first launch.
  const copies = store.getRowIds('recipes').filter((recipeId) => {
    if (store.getCell('recipes', recipeId, 'title') !== original.title) {
      return false; // Quicker than reading every recipe.
    }
    const recipe = getRecipe(store, recipeId);
    return recipe !== undefined && contentText(recipe) === contentText(original);
  });
  // Without a copy, it was deleted or edited here. Say so under the fixed id
  // too, or a new device would bring it back.
  mergeSample(store, createSampleStore(sample, copies.length > 0 ? 'kept' : 'removed'));
  copies.forEach((copyId) => replaceRecipe(store, copyId, id));
}

/**
 * Gives samples that were added with random ids their fixed ones, together with
 * their favorite mark, dishes and questions. One that the user edited stays as
 * a recipe of their own.
 *
 * Call it on every launch, after `addSampleRecipes`. It handles each sample only
 * while the store has no trace of its fixed id, not even deleted, so once per
 * device: a recipe written later is never taken for a sample.
 */
export function moveOldSamples(
  store: AppStore,
  samples: readonly SampleRecipe[] = sampleRecipes,
): void {
  if (!store.getValue('sampleRecipesAdded')) {
    return;
  }
  store.transaction(() => {
    samples
      .filter(({ key }) => OLD_SAMPLE_KEYS.includes(key))
      .forEach((sample) => moveOldSample(store, sample));
  });
}
