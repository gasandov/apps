import { type SampleRecipe, sampleRecipes, SAMPLES_REVISION } from '@/i18n/sample-recipes';

import { type AppStore, createAppStore } from './create-store';
import { addRecipe, deleteRecipe } from './recipes';

/**
 * Sample recipes have the same ids and time stamps on every device, so devices
 * and tabs that each added them end up with one copy when they merge.
 *
 * When two devices disagree about a value, the newest stamp wins. These stamps
 * are milliseconds after 1970, so anything a person does is newer: a device
 * that adds the samples late can't undo edits or deletions made elsewhere.
 * Among themselves, a later one in this list wins:
 */
const STAMP_TIMES = {
  /** Added on first launch. */
  added: SAMPLES_REVISION,
  /** Deleted or edited here back when samples had random ids (`old-samples.ts`). */
  removed: 1_000,
  /** Still here from back then, so another device's `removed` must not take it away. */
  kept: 2_000 + SAMPLES_REVISION,
};

export function sampleRecipeId(key: string): string {
  return `sample-${key}`;
}

/** The ids of the recipe, its ingredient lines and its steps, in the order `addRecipe` asks. */
function sampleRowIds({ key, ingredients, steps }: SampleRecipe): string[] {
  const id = sampleRecipeId(key);
  return [
    id,
    ...ingredients.map((_line, index) => `${id}-ingredient-${index + 1}`),
    ...steps.map((_step, index) => `${id}-step-${index + 1}`),
  ];
}

/**
 * A store of its own with only this sample in it, or only its deletion. The
 * store's clock stands still, which is how the sample gets its old time stamps.
 */
export function createSampleStore(
  sample: SampleRecipe,
  state: keyof typeof STAMP_TIMES = 'added',
): AppStore {
  const store = createAppStore('samples', () => STAMP_TIMES[state]);
  const ids = sampleRowIds(sample).values();
  const newId = () => {
    const { value } = ids.next();
    if (value === undefined) {
      throw new Error('A sample recipe has more rows than ids');
    }
    return value;
  };
  const id = addRecipe(store, sample, { newId, now: () => sample.createdAt });
  if (state === 'removed') {
    deleteRecipe(store, id);
  }
  return store;
}

/** Merges the sample in. Whatever the store has with a newer stamp stays. */
export function mergeSample(store: AppStore, sampleStore: AppStore): void {
  const [tables] = sampleStore.getMergeableTableDiff({});
  store.applyMergeableChanges([tables, [{}], 1]);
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
  const sampleStores = samples.map((sample) => createSampleStore(sample));
  store.transaction(() => {
    sampleStores.forEach((sampleStore) => mergeSample(store, sampleStore));
    store.setValue('sampleRecipesAdded', true);
  });
  return true;
}
