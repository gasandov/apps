import { sampleRecipes } from '@/i18n/sample-recipes';

import { timeOf } from '../change-times';
import { type AppStore, createAppStore } from '../create-store';
import { contentHash, exportContent, mergeContent } from '../mergeable-content';
import { allCells, applyStamped, type Cells, mapIds, type Stamp } from '../mergeable-stamps';
import { addRecipe, deleteRecipe, getRecipe, listRecipeIds, updateRecipe } from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import { expectSame, pastaInput, SAMPLE_IDS, testDeps } from './helpers';

const [PASTA, RED_RICE] = SAMPLE_IDS;

function newDevice(): AppStore {
  const store = createAppStore();
  addSampleRecipes(store);
  return store;
}

describe('addSampleRecipes', () => {
  it('adds every sample recipe on first launch, in the order they are written', () => {
    const store = createAppStore();
    expect(addSampleRecipes(store)).toBe(true);
    expect(listRecipeIds(store)).toEqual(SAMPLE_IDS);
    expect(store.getRowIds('recipes')).toEqual(SAMPLE_IDS);
    sampleRecipes.forEach(({ key, ...sample }) => {
      expect(getRecipe(store, `sample-${key}`)).toMatchObject(sample);
    });
    expect(store.getValue('sampleRecipesAdded')).toBe(true);
  });

  it('uses the same row ids whatever the order or titles', () => {
    const store = newDevice();
    const other = createAppStore();
    addSampleRecipes(
      other,
      [...sampleRecipes].reverse().map((sample) => ({ ...sample, title: `Otra ${sample.key}` })),
    );
    for (const tableId of ['recipes', 'recipeIngredients', 'recipeSteps'] as const) {
      expect(other.getRowIds(tableId).sort()).toEqual(store.getRowIds(tableId).sort());
    }
    expect(getRecipe(other, RED_RICE)?.title).toBe('Otra red-rice');
    expect(store.getRowIds('recipeSteps')).toContain('sample-red-rice-step-1');
    expect(store.getRowIds('recipeIngredients')).toContain('sample-red-rice-ingredient-7');
  });

  it('does not add them again, even after the user deletes them', () => {
    const store = newDevice();
    listRecipeIds(store).forEach((id) => deleteRecipe(store, id));
    expect(addSampleRecipes(store)).toBe(false);
    expect(store.getRowCount('recipes')).toBe(0);
  });

  it('sets the flag even when there are no sample recipes', () => {
    const store = createAppStore();
    expect(addSampleRecipes(store, [])).toBe(true);
    expect(store.getRowCount('recipes')).toBe(0);
    expect(addSampleRecipes(store)).toBe(false);
  });

  it('keeps the user recipes that already exist, and lists them before the samples', () => {
    const store = createAppStore();
    const own = addRecipe(store, pastaInput({ title: 'Mi receta' }), testDeps());
    addSampleRecipes(store);
    expect(listRecipeIds(store)).toEqual([own, ...SAMPLE_IDS]);
    expect(getRecipe(store, own)?.title).toBe('Mi receta');
  });

  it('adds nothing and leaves the flag off if one sample recipe is invalid', () => {
    const store = createAppStore();
    const invalid = { ...pastaInput({ title: '' }), key: 'invalid', createdAt: 1 };
    expect(() => addSampleRecipes(store, [...sampleRecipes, invalid])).toThrow();
    // So a later launch can retry.
    expect(store.getRowCount('recipes')).toBe(0);
    expect(store.getValue('sampleRecipesAdded')).toBe(false);
  });

  it.each([
    ['new', () => undefined],
    ['full', (store: AppStore) => void addRecipe(store, pastaInput(), testDeps())],
  ])('leaves the clock of a %s store alone', (_name, fill) => {
    const now = 1_700_000_000_000;
    const stampsOn = (device: string, withSamples: boolean) => {
      const store = createAppStore(device, () => now);
      fill(store);
      if (withSamples) {
        addSampleRecipes(store);
      } else {
        store.setValue('sampleRecipesAdded', true);
      }
      store.setValue('showDinner', true);
      const [, [values]] = store.getMergeableContent();
      return [values.sampleRecipesAdded?.[1], values.showDinner?.[1]];
    };
    // Real time and the device's own mark: just what they would be without samples.
    expect(stampsOn('one', true)).toEqual(stampsOn('one', false));
    expect(stampsOn('one', true)).not.toEqual(stampsOn('two', true));
  });

  /** Every cell by where it is, with its value and time. */
  const stampsOf = (store: AppStore) => {
    const stamps = new Map<string, Stamp<unknown>>();
    mapIds(allCells(store, store.getTables()), (rows, tableId) =>
      mapIds(rows, (cells, rowId) =>
        mapIds(cells, (stamp, cellId) => {
          stamps.set(`${tableId}/${rowId}/${cellId}`, stamp);
        }),
      ),
    );
    return stamps;
  };

  it.each<[string, (sample: (typeof sampleRecipes)[number]) => Partial<typeof sample>]>([
    ['title', ({ title }) => ({ title: `${title}.` })],
    ['notes', () => ({ notes: 'Otra nota' })],
    ['step', ({ steps }) => ({ steps: steps.map((step) => `${step} Bien.`) })],
    ['number of steps', ({ steps }) => ({ steps: ['Lava todo.', ...steps] })],
    ['ingredient', ({ ingredients }) => ({ ingredients: ingredients.slice(1) })],
    ['date', ({ createdAt }) => ({ createdAt: createdAt + 1 })],
  ])('never gives one time to two texts, if a new app corrects the %s', async (_name, correct) => {
    const [old, corrected] = [newDevice(), createAppStore()];
    addSampleRecipes(
      corrected,
      sampleRecipes.map((sample) => ({ ...sample, ...correct(sample) })),
    );
    const others = stampsOf(corrected);
    const changed = [...stampsOf(old)].filter(([id, [value]]) => others.get(id)?.[0] !== value);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.filter(([id, [, time]]) => others.get(id)?.[1] === time)).toEqual([]);
    old.merge(corrected);
    expectSame(old, corrected);
    expect(contentHash(old)).toBe(contentHash(corrected));
  });

  it('is saved and read back with its old time stamps', async () => {
    const store = newDevice();
    const reloaded = createAppStore();
    await mergeContent(reloaded, exportContent(store).text);
    expectSame(reloaded, store);
    expect(contentHash(reloaded)).toBe(contentHash(store));
  });
});

/** Merges both ways, starting with either device, and returns what each ends up with. */
describe.each([
  ['the new device first', (a: AppStore, b: AppStore) => b.merge(a)],
  ['the old device first', (a: AppStore, b: AppStore) => a.merge(b)],
])('merging a brand-new device, %s', (_name, merge) => {
  it('keeps one copy of each sample', () => {
    const [a, b] = [newDevice(), newDevice()];
    merge(a, b);
    expectSame(a, b);
    expect(listRecipeIds(a)).toEqual(SAMPLE_IDS);
    expect(a.getRowCount('recipeSteps')).toBe(sampleRecipes.flatMap(({ steps }) => steps).length);
    expect(a.getRowCount('recipeIngredients')).toBe(
      sampleRecipes.flatMap(({ ingredients }) => ingredients).length,
    );
  });

  it('keeps edits and deletions made before it existed', () => {
    const a = newDevice();
    updateRecipe(
      a,
      PASTA,
      pastaInput({ title: 'Mi pasta', steps: ['Solo un paso.'], photoUri: 'photo:1' }),
    );
    deleteRecipe(a, RED_RICE);
    const edited = getRecipe(a, PASTA);
    const b = newDevice();
    merge(a, b);
    expectSame(a, b);
    expect(getRecipe(b, PASTA)).toEqual(edited);
    expect(edited).toMatchObject({ title: 'Mi pasta', steps: ['Solo un paso.'] });
    expect(edited?.ingredients).toHaveLength(2);
    expect(getRecipe(b, RED_RICE)).toBeUndefined();
    expect(b.getRowIds('recipeSteps').filter((id) => id.startsWith(RED_RICE))).toEqual([]);
  });
});

/** As the app did it before 2026-12-28, when the times didn't depend on the content. */
function oldDevice(): AppStore {
  const store = newDevice();
  const again = createAppStore();
  const mark = timeOf(0, 'samples').slice(-5);
  const retimed = mapIds(allCells(store, store.getTables()), (rows) =>
    mapIds(rows, (cells) =>
      // The same instant and counter, with the mark that they all had.
      mapIds(cells, ([value, time = '']): Cells[string] => [value, `${time.slice(0, -5)}${mark}`]),
    ),
  );
  applyStamped(again, retimed);
  again.setValue('sampleRecipesAdded', true);
  return again;
}

it.each([
  ['the new device first', (a: AppStore, b: AppStore) => b.merge(a)],
  ['the old device first', (a: AppStore, b: AppStore) => a.merge(b)],
])('merges with samples that have the times of before, %s', (_name, merge) => {
  const old = oldDevice();
  expect(contentHash(old)).not.toBe(contentHash(newDevice()));
  updateRecipe(old, PASTA, pastaInput({ title: 'Mi pasta', steps: ['Solo un paso.'] }));
  deleteRecipe(old, RED_RICE);
  const edited = getRecipe(old, PASTA);
  const fresh = newDevice();
  merge(old, fresh);
  expectSame(old, fresh);
  expect(contentHash(old)).toBe(contentHash(fresh));
  expect(listRecipeIds(fresh)).toEqual(SAMPLE_IDS.filter((id) => id !== RED_RICE));
  expect(getRecipe(fresh, PASTA)).toEqual(edited);
  for (const tableId of ['recipeSteps', 'recipeIngredients'] as const) {
    expect(fresh.getRowIds(tableId).filter((id) => id.startsWith(RED_RICE))).toEqual([]);
  }
});

describe('sampleRecipes', () => {
  it.each(sampleRecipes.map((recipe) => [recipe.title, recipe]))(
    '%s has ingredients, steps and valid servings',
    (_title, recipe) => {
      expect(recipe.ingredients.length).toBeGreaterThan(0);
      expect(recipe.steps.length).toBeGreaterThan(0);
      expect(recipe.baseServings).toBeGreaterThan(0);
      for (const line of recipe.ingredients) {
        // "Al gusto" lines have no amount and must not scale.
        expect(line.quantity === null).toBe(!line.scalable);
      }
    },
  );

  it('has the 500 g pasta for 4 servings example from the spec', () => {
    expect(sampleRecipes[0]).toMatchObject({
      title: 'Pasta con jitomate',
      baseServings: 4,
      ingredients: expect.arrayContaining([
        expect.objectContaining({ quantity: 500, unit: 'g', ingredientName: 'pasta corta' }),
      ]),
    });
  });

  it('never changes a released sample: to change one, replace it with a new key', () => {
    const { createHash } = jest.requireActual('crypto');
    const fingerprints = sampleRecipes.map((sample): [string, string] => [
      sample.key,
      createHash('sha256').update(JSON.stringify(sample)).digest('hex').slice(0, 16),
    ]);
    // Only add lines here. Never edit one, nor use the key of a sample that is gone.
    const released = {
      'tomato-pasta': '1711aed7f4f68d15',
      'red-rice': '7d1222e7e3882254',
      'rice-pudding': '5082675085096d74',
    };
    expect(released).toMatchObject(Object.fromEntries(fingerprints));
  });
});
