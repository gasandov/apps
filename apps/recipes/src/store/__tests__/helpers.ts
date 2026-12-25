import type { AppStore } from '../create-store';
import type { NewDish } from '../menus';
import { addRecipe, type Deps, type RecipeInput } from '../recipes';

/** Deterministic ids and clock for tests. */
export function testDeps(): Deps {
  let id = 0;
  let time = 1000;
  return {
    newId: () => `id-${++id}`,
    now: () => ++time,
  };
}

export function pastaInput(overrides: Partial<RecipeInput> = {}): RecipeInput {
  return {
    title: 'Pasta con jitomate',
    baseServings: 4,
    ingredients: [
      { quantity: 500, unit: 'g', ingredientName: 'pasta', note: '', scalable: true },
      { quantity: null, unit: null, ingredientName: 'sal', note: 'al gusto', scalable: false },
    ],
    steps: ['Cuece la pasta.', 'Sirve.'],
    ...overrides,
  };
}

/** The fixed ids of the sample recipes, in list order. Released ids must never change. */
export const SAMPLE_IDS = [
  'sample-tomato-pasta',
  'sample-red-rice',
  'sample-rice-pudding',
] as const;

/** Adds samples as the app did when their ids were random. Returns the ids. */
export function addOldSamples(
  store: AppStore,
  samples: readonly RecipeInput[],
  { newId, now }: Deps,
): string[] {
  const base = now();
  const ids = samples.map((sample, index) =>
    addRecipe(store, sample, { newId, now: () => base + samples.length - index }),
  );
  store.setValue('sampleRecipesAdded', true);
  return ids;
}

export function dishOf(recipeId: string): NewDish {
  return {
    weekStart: '2026-12-21',
    recipeId,
    day: 0,
    meal: 'lunch',
    course: 'Plato fuerte',
    servings: 4,
    days: 1,
  };
}

/** Same stamps and same visible data. Equal hashes alone don't prove the second. */
export function expectSame(a: AppStore, b: AppStore): void {
  expect(a.getTables()).toEqual(b.getTables());
  expect(a.getValues()).toEqual(b.getValues());
  expect(a.getMergeableContent()).toEqual(b.getMergeableContent());
}
