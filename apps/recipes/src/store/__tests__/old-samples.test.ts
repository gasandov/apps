import { sampleRecipes } from '@/i18n/sample-recipes';

import { type AppStore, createAppStore } from '../create-store';
import { groceryListFromTables, setItemChecked } from '../grocery';
import { addDish } from '../menus';
import { contentHash } from '../mergeable-content';
import { moveOldSamples } from '../old-samples';
import { addRecipeMessage, recipeChatFromTable } from '../recipe-chat';
import {
  addRecipe,
  deleteRecipe,
  getRecipe,
  isFavorite,
  listRecipeIds,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import { addOldSamples, dishOf, expectSame, pastaInput, SAMPLE_IDS, testDeps } from './helpers';

const [PASTA, RED_RICE, PUDDING] = SAMPLE_IDS;

/** A device from when samples had random ids, before it is updated. */
function oldDevice(name = 'a') {
  const store = createAppStore();
  const deps = testDeps();
  const [pasta = '', redRice = '', pudding = ''] = addOldSamples(store, sampleRecipes, {
    ...deps,
    newId: () => `${name}-${deps.newId()}`,
  });
  return { store, pasta, redRice, pudding };
}

function newDevice(): AppStore {
  const store = createAppStore();
  addSampleRecipes(store);
  moveOldSamples(store);
  return store;
}

const dishRecipes = (store: AppStore) =>
  Object.values(store.getTable('menuItems')).map(({ recipeId }) => recipeId);

const messagesOf = (store: AppStore, id: string) =>
  recipeChatFromTable(store.getTable('recipeMessages'), id).map(({ content }) => content);

const groceries = (store: AppStore) =>
  groceryListFromTables('2026-12-21', {
    menuItems: store.getTable('menuItems'),
    recipes: store.getTable('recipes'),
    recipeIngredients: store.getTable('recipeIngredients'),
    ingredients: store.getTable('ingredients'),
    groceryItems: store.getTable('groceryItems'),
    mealsOut: store.getTable('mealsOut'),
  });

const mergeOrders: [string, (a: AppStore, b: AppStore) => unknown][] = [
  ['a into b first', (a, b) => a.merge(b)],
  ['b into a first', (a, b) => b.merge(a)],
];

describe('moveOldSamples', () => {
  it('moves untouched samples and leaves nothing of the old ones', () => {
    const { store } = oldDevice();
    moveOldSamples(store);
    expect(listRecipeIds(store)).toEqual(SAMPLE_IDS);
    const fresh = newDevice();
    for (const tableId of ['recipes', 'recipeIngredients', 'recipeSteps'] as const) {
      expect(store.getTable(tableId)).toEqual(fresh.getTable(tableId));
    }
  });

  it('takes the favorite, dishes, questions and grocery ticks along', () => {
    const { store, pasta } = oldDevice();
    toggleFavorite(store, pasta, { ...testDeps(), now: () => 77 });
    addDish(store, dishOf(pasta), testDeps());
    addRecipeMessage(store, pasta, { role: 'user', content: '¿Y sin ajo?' }, testDeps());
    const [first] = groceries(store);
    if (first === undefined) throw new Error('The grocery list is empty');
    setItemChecked(store, '2026-12-21', first, true);
    const list = groceries(store);
    moveOldSamples(store);

    expect(store.getTable('favorites')).toEqual({ [PASTA]: { createdAt: 77 } });
    expect(dishRecipes(store)).toEqual([PASTA]);
    expect(messagesOf(store, PASTA)).toEqual(['¿Y sin ajo?']);
    expect(groceries(store)).toEqual(list);
    expect(list.filter(({ checked }) => checked)).toHaveLength(1);
  });

  it('leaves edited samples and other recipes as they are', () => {
    const { store, pasta, redRice } = oldDevice();
    const original = getRecipe(store, redRice);
    if (original === undefined) throw new Error('No sample');
    updateRecipe(store, pasta, pastaInput({ photoUri: 'photo:1' }));
    updateRecipe(store, redRice, { ...original, notes: 'Con chícharos' });
    toggleFavorite(store, pasta);
    addDish(store, dishOf(pasta), testDeps());
    const own = addRecipe(store, pastaInput({ title: 'Arroz con leche' }), testDeps());
    const before = [pasta, redRice, own].map((id) => getRecipe(store, id));
    moveOldSamples(store);

    expect([pasta, redRice, own].map((id) => getRecipe(store, id))).toEqual(before);
    expect(store.getRowIds('recipes').sort()).toEqual([pasta, redRice, own, PUDDING].sort());
    expect(isFavorite(store, pasta)).toBe(true);
    expect(dishRecipes(store)).toEqual([pasta]);
  });

  it('does not bring deleted samples back', () => {
    const { store, pasta, redRice, pudding } = oldDevice();
    [pasta, redRice, pudding].forEach((id) => deleteRecipe(store, id));
    addSampleRecipes(store);
    moveOldSamples(store);
    expect(store.getTables()).toEqual({});
  });

  it('joins the double samples of two tabs opened on a first launch', () => {
    const [one, two] = [oldDevice('one'), oldDevice('two')];
    one.store.merge(two.store);
    toggleFavorite(one.store, one.pasta);
    addDish(one.store, dishOf(two.pasta), testDeps());
    moveOldSamples(one.store);
    expect(listRecipeIds(one.store)).toEqual(SAMPLE_IDS);
    expect(isFavorite(one.store, PASTA)).toBe(true);
    expect(dishRecipes(one.store)).toEqual([PASTA]);
  });

  it('changes nothing the second time, nor on a new device or before the samples', () => {
    const { store, pasta, redRice } = oldDevice();
    updateRecipe(store, pasta, pastaInput());
    deleteRecipe(store, redRice);
    moveOldSamples(store);
    const added = createAppStore();
    addSampleRecipes(added);
    for (const done of [store, added, createAppStore()]) {
      const before = done.getMergeableContent();
      const hash = contentHash(done);
      moveOldSamples(done);
      expect(done.getMergeableContent()).toEqual(before);
      expect(contentHash(done)).toBe(hash);
    }
  });

  /** Dependencies for what is done after the update. */
  const laterDeps = () => ({ ...testDeps(), now: () => Date.UTC(2027, 0, 1) });

  it('never takes a recipe typed in later like a sample that was deleted before', () => {
    const { store, pasta } = oldDevice();
    deleteRecipe(store, pasta);
    moveOldSamples(store);
    const [sample] = sampleRecipes;
    if (sample === undefined) throw new Error('No sample');
    const own = addRecipe(store, sample, laterDeps());
    moveOldSamples(store);
    expect(store.getRowIds('recipes').sort()).toEqual([own, RED_RICE, PUDDING].sort());
  });

  it.each([
    ['still there', () => undefined],
    ['deleted', (store: AppStore) => void deleteRecipe(store, PASTA)],
    ['edited', (store: AppStore) => void updateRecipe(store, PASTA, pastaInput())],
  ])('never takes a recipe typed in later like a sample that is %s', (_name, change) => {
    const store = newDevice();
    change(store);
    const [sample] = sampleRecipes;
    if (sample === undefined) throw new Error('No sample');
    const own = addRecipe(store, sample, testDeps());
    const before = store.getMergeableContent();
    moveOldSamples(store);
    expect(store.getMergeableContent()).toEqual(before);
    expect(getRecipe(store, own)?.title).toBe('Pasta con jitomate');
  });
});

describe.each(mergeOrders)('merging after the move, %s', (_name, merge) => {
  it('keeps one copy of samples moved on two devices, with what each had', () => {
    const [a, b] = [oldDevice('a'), oldDevice('b')];
    [a, b].forEach(({ store, pasta }, index) => {
      const deps = { newId: () => `row-${index}`, now: () => index };
      toggleFavorite(store, pasta, deps);
      addDish(store, dishOf(pasta), deps);
      addRecipeMessage(store, pasta, { role: 'user', content: `Pregunta ${index}` }, deps);
      moveOldSamples(store);
    });
    merge(a.store, b.store);

    expectSame(a.store, b.store);
    expect(listRecipeIds(a.store)).toEqual(SAMPLE_IDS);
    expect(a.store.getRowIds('favorites')).toEqual([PASTA]);
    expect(dishRecipes(a.store)).toEqual([PASTA, PASTA]);
    expect(messagesOf(a.store, PASTA)).toEqual(['Pregunta 0', 'Pregunta 1']);
  });

  describe.each([
    ['deleted', (store: AppStore, id: string) => void deleteRecipe(store, id)],
    ['edited', (store: AppStore, id: string) => void updateRecipe(store, id, pastaInput())],
  ])('a sample %s on an old device', (_change, change) => {
    it.each<[string, (store: AppStore) => unknown]>([
      ['favorited', (store) => toggleFavorite(store, PASTA)],
      ['planned', (store) => addDish(store, dishOf(PASTA), testDeps())],
      [
        'asked about',
        (store) => addRecipeMessage(store, PASTA, { role: 'user', content: 'Hola' }, testDeps()),
      ],
      ['edited', (store) => updateRecipe(store, PASTA, pastaInput({ notes: 'Con queso' }))],
      ['left alone', () => undefined],
    ])('is not lost on a new device where it was %s', (_use, use) => {
      const { store: a, pasta } = oldDevice();
      change(a, pasta);
      moveOldSamples(a);
      const own = getRecipe(a, pasta);
      const n = newDevice();
      use(n);
      const before = n.getTables();
      const recipe = getRecipe(n, PASTA);
      merge(a, n);

      expectSame(a, n);
      expect(n.getTables()).toMatchObject(before);
      expect(recipe).toBeDefined();
      expect(getRecipe(a, PASTA)).toEqual(recipe);
      expect(getRecipe(a, pasta)).toEqual(own);

      // It came back on the old device. Deleting it there is final.
      deleteRecipe(a, PASTA);
      merge(a, n);
      const another = newDevice();
      merge(a, another);
      merge(n, another);
      moveOldSamples(a);
      for (const store of [a, n, another]) {
        expect(getRecipe(store, PASTA)).toBeUndefined();
        expect(getRecipe(store, pasta)).toEqual(own);
      }
    });
  });
});
