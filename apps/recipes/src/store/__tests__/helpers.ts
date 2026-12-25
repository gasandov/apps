import type { AppStore } from '../create-store';
import type { Deps, RecipeInput } from '../recipes';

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

/** Same stamps and same visible data. Equal hashes alone don't prove the second. */
export function expectSame(a: AppStore, b: AppStore): void {
  expect(a.getTables()).toEqual(b.getTables());
  expect(a.getValues()).toEqual(b.getValues());
  expect(a.getMergeableContent()).toEqual(b.getMergeableContent());
}
