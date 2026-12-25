import { createAppStore } from '../create-store';
import { addRecipe, deleteRecipe, updateRecipe } from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import { countOwnRecipes, storageNotice } from '../storage-notices';
import { MOCK_ID_PREFIX } from '../synced-data';
import { pastaInput, SAMPLE_IDS, testDeps } from './helpers';

describe('countOwnRecipes', () => {
  it('leaves out samples, even edited, mocks and deleted recipes', () => {
    const store = createAppStore();
    const deps = testDeps();
    addSampleRecipes(store);
    updateRecipe(store, SAMPLE_IDS[0], pastaInput({ title: 'Editada' }), deps);
    let row = 0;
    addRecipe(store, pastaInput(), { ...deps, newId: () => `${MOCK_ID_PREFIX}1-${row++}` });
    expect(countOwnRecipes(store.getRowIds('recipes'))).toBe(0);

    addRecipe(store, pastaInput(), deps);
    const deleted = addRecipe(store, pastaInput(), deps);
    expect(countOwnRecipes(store.getRowIds('recipes'))).toBe(2);
    deleteRecipe(store, deleted);
    expect(countOwnRecipes(store.getRowIds('recipes'))).toBe(1);
  });
});

describe('storageNotice', () => {
  const facts = {
    status: 'ok',
    warnLowSpace: false,
    ownRecipes: 0,
    firstRecipesDismissed: false,
  } as const;

  it('says where recipes are from the third one on, until dismissed', () => {
    expect(storageNotice({ ...facts, ownRecipes: 2 })).toBeUndefined();
    expect(storageNotice({ ...facts, ownRecipes: 3 })).toBe('firstRecipes');
    expect(storageNotice({ ...facts, ownRecipes: 50 })).toBe('firstRecipes');
    expect(storageNotice({ ...facts, ownRecipes: 50, firstRecipesDismissed: true })).toBe(
      undefined,
    );
  });

  it('shows only the most urgent one', () => {
    const both = { ...facts, ownRecipes: 3, warnLowSpace: true };
    expect(storageNotice(both)).toBe('lowSpace');
    expect(storageNotice({ ...both, status: 'saveFailed' })).toBe('saveFailed');
    expect(storageNotice({ ...both, status: 'refused' })).toBe('refused');
  });
});
