import { type SampleRecipe, sampleRecipes } from '@/i18n/sample-recipes';

import { type AppStore, createAppStore } from './create-store';
import { addRecipe } from './recipes';

/**
 * Sample recipes have the same ids and time stamps on every device, so devices
 * and tabs that each added them end up with one copy when they merge.
 *
 * When two devices disagree about a value, the newest stamp wins. This time is
 * one millisecond after 1970, so anything a person does is newer: a device that
 * adds the samples late can't undo edits or deletions made elsewhere.
 *
 * The rest of each stamp depends on what the sample says (see `createSampleStore`).
 */
export const SAMPLE_STAMP_TIME = 1;

/** Sample recipes and their rows have ids that start with this. */
export const SAMPLE_ID_PREFIX = 'sample-';

/** The ids of the recipe, its ingredient lines and its steps, in the order `addRecipe` asks. */
function sampleRowIds({ key, ingredients, steps }: SampleRecipe): string[] {
  const id = `${SAMPLE_ID_PREFIX}${key}`;
  return [
    id,
    ...ingredients.map((_line, index) => `${id}-ingredient-${index + 1}`),
    ...steps.map((_step, index) => `${id}-step-${index + 1}`),
  ];
}

/**
 * A store of its own with only this sample in it. The store's clock stands
 * still, which is how the sample gets its old time stamps.
 *
 * Its content takes the place of the store's id, as in `timeOf`. Two versions of
 * the app with different texts for one sample must never give them the same time:
 * nothing would settle it. Which text wins is chance, and it may be a mix of both,
 * so a released sample still never changes (decision 0024).
 */
function createSampleStore(sample: SampleRecipe): AppStore {
  const store = createAppStore(JSON.stringify(sample), () => SAMPLE_STAMP_TIME);
  const ids = sampleRowIds(sample).values();
  const newId = () => {
    const { value } = ids.next();
    if (value === undefined) {
      throw new Error('A sample recipe has more rows than ids');
    }
    return value;
  };
  addRecipe(store, sample, { newId, now: () => sample.createdAt });
  return store;
}

/**
 * Adds the sample recipes once, on first launch. A flag in the store keeps
 * them from coming back after the user deletes them. Returns true if added.
 */
export function addSampleRecipes(
  store: AppStore,
  samples: readonly SampleRecipe[] = sampleRecipes,
): boolean {
  if (store.getValue('sampleRecipesAdded')) {
    return false;
  }
  const sampleStores = samples.map(createSampleStore);
  store.transaction(() => {
    for (const sampleStore of sampleStores) {
      const [tables] = sampleStore.getMergeableTableDiff({});
      store.applyMergeableChanges([tables, [{}], 1]);
    }
    store.setValue('sampleRecipesAdded', true);
  });
  return true;
}
