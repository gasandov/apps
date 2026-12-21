import { createAppStore } from '../create-store';
import {
  addRecipe,
  deleteRecipe,
  filterableRecipesFromTables,
  getRecipe,
  type IngredientLine,
  isFavorite,
  listRecipeIds,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { pastaInput, testDeps } from './helpers';

describe('addRecipe and getRecipe', () => {
  it('saves a recipe and reads it back with ingredients and steps in order', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput({ cuisine: 'Italiana' }), testDeps());

    expect(getRecipe(store, id)).toEqual({
      id,
      title: 'Pasta con jitomate',
      description: '',
      notes: '',
      cuisine: 'Italiana',
      course: '',
      baseServings: 4,
      prepMinutes: null,
      cookMinutes: null,
      photoUri: '',
      sourceUrl: '',
      sourceType: 'manual',
      createdAt: 1001,
      updatedAt: 1001,
      ingredients: pastaInput().ingredients,
      steps: ['Cuece la pasta.', 'Sirve.'],
    });
  });

  it('trims the title', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput({ title: '  Sopa  ' }), testDeps());
    expect(getRecipe(store, id)?.title).toBe('Sopa');
  });

  it('rejects an empty title or non-positive servings', () => {
    const store = createAppStore();
    expect(() => addRecipe(store, pastaInput({ title: '  ' }))).toThrow();
    expect(() => addRecipe(store, pastaInput({ baseServings: 0 }))).toThrow();
    expect(() => addRecipe(store, pastaInput({ baseServings: Number.NaN }))).toThrow();
    expect(store.getRowCount('recipes')).toBe(0);
  });

  it('rejects negative and infinite servings but accepts fractional ones', () => {
    const store = createAppStore();
    expect(() => addRecipe(store, pastaInput({ baseServings: -1 }))).toThrow();
    expect(() =>
      addRecipe(store, pastaInput({ baseServings: Number.POSITIVE_INFINITY })),
    ).toThrow();
    const id = addRecipe(store, pastaInput({ baseServings: 0.5 }), testDeps());
    expect(getRecipe(store, id)?.baseServings).toBe(0.5);
  });

  it('does not write any row when validation fails', () => {
    const store = createAppStore();
    expect(() => addRecipe(store, pastaInput({ title: '' }))).toThrow();
    expect(store.getRowCount('recipeIngredients')).toBe(0);
    expect(store.getRowCount('recipeSteps')).toBe(0);
  });

  it('keeps zero minutes and fractional quantities as given', () => {
    const store = createAppStore();
    const id = addRecipe(
      store,
      pastaInput({
        prepMinutes: 0,
        cookMinutes: 15,
        ingredients: [
          { quantity: 0.25, unit: 'cup', ingredientName: 'aceite', note: '', scalable: true },
        ],
      }),
      testDeps(),
    );
    const recipe = getRecipe(store, id);
    expect(recipe?.prepMinutes).toBe(0);
    expect(recipe?.cookMinutes).toBe(15);
    expect(recipe?.ingredients[0]?.quantity).toBe(0.25);
  });

  it('trims ingredient names but keeps unit and note as given', () => {
    const store = createAppStore();
    const id = addRecipe(
      store,
      pastaInput({
        ingredients: [
          {
            quantity: 2,
            unit: 'piece',
            ingredientName: '  jitomate ',
            note: 'picado',
            scalable: true,
          },
        ],
      }),
      testDeps(),
    );
    expect(getRecipe(store, id)?.ingredients).toEqual([
      { quantity: 2, unit: 'piece', ingredientName: 'jitomate', note: 'picado', scalable: true },
    ]);
  });

  it('accepts a recipe with no ingredients and no steps', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput({ ingredients: [], steps: [] }), testDeps());
    const recipe = getRecipe(store, id);
    expect(recipe?.ingredients).toEqual([]);
    expect(recipe?.steps).toEqual([]);
  });

  it('orders steps by numeric position, not by id or text', () => {
    const store = createAppStore();
    const steps = Array.from({ length: 12 }, (_, i) => `Paso ${i + 1}`);
    const id = addRecipe(store, pastaInput({ steps }), testDeps());
    expect(getRecipe(store, id)?.steps).toEqual(steps);
  });

  it('orders children by position even if rows were stored out of order', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput({ ingredients: [], steps: [] }), testDeps());
    store.setRow('recipeSteps', 's-b', { recipeId: id, position: 1, text: 'Segundo' });
    store.setRow('recipeSteps', 's-a', { recipeId: id, position: 0, text: 'Primero' });
    expect(getRecipe(store, id)?.steps).toEqual(['Primero', 'Segundo']);
  });

  it('returns undefined for an unknown id', () => {
    expect(getRecipe(createAppStore(), 'missing')).toBeUndefined();
  });

  it('lists recipes newest first', () => {
    const store = createAppStore();
    const deps = testDeps();
    const first = addRecipe(store, pastaInput(), deps);
    const second = addRecipe(store, pastaInput({ title: 'Arroz' }), deps);
    expect(listRecipeIds(store)).toEqual([second, first]);
  });
});

describe('updateRecipe', () => {
  it('replaces fields, ingredients and steps and keeps createdAt', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);

    const updated = updateRecipe(
      store,
      id,
      pastaInput({
        baseServings: 2,
        ingredients: [
          { quantity: 1, unit: 'kg', ingredientName: 'pasta', note: '', scalable: true },
        ],
        steps: ['Nuevo paso.'],
      }),
      deps,
    );

    expect(updated).toBe(true);
    const recipe = getRecipe(store, id);
    expect(recipe?.baseServings).toBe(2);
    expect(recipe?.ingredients).toHaveLength(1);
    expect(recipe?.steps).toEqual(['Nuevo paso.']);
    expect(recipe?.createdAt).toBe(1001);
    expect(recipe?.updatedAt).toBeGreaterThan(1001);
    expect(store.getRowCount('recipeIngredients')).toBe(1);
    expect(store.getRowCount('recipeSteps')).toBe(1);
  });

  it('clears optional fields that the new input leaves out', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(
      store,
      pastaInput({ cuisine: 'Italiana', prepMinutes: 10, sourceType: 'instagram' }),
      deps,
    );

    updateRecipe(store, id, pastaInput(), deps);

    const recipe = getRecipe(store, id);
    expect(recipe?.cuisine).toBe('');
    expect(recipe?.prepMinutes).toBeNull();
    expect(recipe?.sourceType).toBe('manual');
  });

  it('throws on invalid input and leaves the recipe unchanged', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);
    const before = getRecipe(store, id);

    expect(() => updateRecipe(store, id, pastaInput({ baseServings: 0 }), deps)).toThrow();
    expect(() => updateRecipe(store, id, pastaInput({ title: ' ' }), deps)).toThrow();
    expect(getRecipe(store, id)).toEqual(before);
  });

  it('does not touch the ingredients and steps of other recipes', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);
    const other = addRecipe(store, pastaInput({ title: 'Arroz' }), deps);
    const otherBefore = getRecipe(store, other);

    updateRecipe(store, id, pastaInput({ ingredients: [], steps: [] }), deps);

    expect(getRecipe(store, other)).toEqual(otherBefore);
    expect(store.getRowCount('recipeIngredients')).toBe(2);
    expect(store.getRowCount('recipeSteps')).toBe(2);
  });

  it('keeps the favorite mark after an update', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);
    toggleFavorite(store, id, deps);
    updateRecipe(store, id, pastaInput({ title: 'Pasta nueva' }), deps);
    expect(isFavorite(store, id)).toBe(true);
  });

  it('returns false for an unknown id and adds nothing', () => {
    const store = createAppStore();
    expect(updateRecipe(store, 'missing', pastaInput())).toBe(false);
    expect(store.getRowCount('recipes')).toBe(0);
  });
});

describe('deleteRecipe', () => {
  it('removes the recipe and everything that points to it', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);
    const other = addRecipe(store, pastaInput({ title: 'Arroz' }), deps);
    toggleFavorite(store, id, deps);
    store.setRow('menuItems', 'm1', { menuId: 'w1', recipeId: id });
    store.setRow('menuItems', 'm2', { menuId: 'w1', recipeId: other });

    expect(deleteRecipe(store, id)).toBe(true);

    expect(getRecipe(store, id)).toBeUndefined();
    expect(isFavorite(store, id)).toBe(false);
    expect(store.getRowIds('menuItems')).toEqual(['m2']);
    expect(getRecipe(store, other)?.ingredients).toHaveLength(2);
    expect(store.getRowCount('recipeIngredients')).toBe(2);
    expect(store.getRowCount('recipeSteps')).toBe(2);
  });

  it('returns false for an unknown id', () => {
    expect(deleteRecipe(createAppStore(), 'missing')).toBe(false);
  });

  it('returns false when deleting the same recipe twice', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput(), testDeps());
    expect(deleteRecipe(store, id)).toBe(true);
    expect(deleteRecipe(store, id)).toBe(false);
    expect(listRecipeIds(store)).toEqual([]);
  });
});

describe('toggleFavorite', () => {
  it('marks and unmarks a recipe', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput(), testDeps());

    expect(toggleFavorite(store, id)).toBe(true);
    expect(isFavorite(store, id)).toBe(true);
    expect(toggleFavorite(store, id)).toBe(false);
    expect(isFavorite(store, id)).toBe(false);
  });

  it('stores the time the recipe was marked', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);
    toggleFavorite(store, id, deps);
    expect(store.getCell('favorites', id, 'createdAt')).toBe(1002);
  });

  it('does not mark a recipe that does not exist', () => {
    const store = createAppStore();
    expect(toggleFavorite(store, 'missing')).toBe(false);
    expect(store.getRowCount('favorites')).toBe(0);
  });
});

describe('updateRecipe row ids', () => {
  it('keeps the ids of ingredient and step rows that still exist', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);
    const ingredientIds = store.getRowIds('recipeIngredients');
    const stepIds = store.getRowIds('recipeSteps');

    updateRecipe(store, id, pastaInput({ steps: ['Cuece la pasta al dente.', 'Sirve.'] }), deps);

    expect(store.getRowIds('recipeIngredients')).toEqual(ingredientIds);
    expect(store.getRowIds('recipeSteps')).toEqual(stepIds);
    expect(getRecipe(store, id)?.steps[0]).toBe('Cuece la pasta al dente.');
  });

  it('adds rows for longer lists and deletes rows for shorter ones', () => {
    const store = createAppStore();
    const deps = testDeps();
    const id = addRecipe(store, pastaInput(), deps);

    updateRecipe(store, id, pastaInput({ steps: ['Uno.', 'Dos.', 'Tres.'] }), deps);
    expect(getRecipe(store, id)?.steps).toEqual(['Uno.', 'Dos.', 'Tres.']);

    updateRecipe(store, id, pastaInput({ ingredients: [], steps: ['Uno.'] }), deps);
    expect(store.getRowCount('recipeIngredients')).toBe(0);
    expect(store.getRowCount('recipeSteps')).toBe(1);
  });
});

describe('ingredient line validation', () => {
  const line: IngredientLine = {
    quantity: 1,
    unit: 'g',
    ingredientName: 'sal',
    note: '',
    scalable: true,
  };

  it.each([
    ['an empty name', { ...line, ingredientName: '  ' }],
    ['a negative quantity', { ...line, quantity: -1 }],
    ['a NaN quantity', { ...line, quantity: Number.NaN }],
    ['a scalable line with no quantity', { ...line, quantity: null }],
  ])('rejects %s', (_label, badLine) => {
    const store = createAppStore();
    expect(() => addRecipe(store, pastaInput({ ingredients: [badLine] }))).toThrow();
    expect(store.getRowCount('recipes')).toBe(0);
  });

  it('rejects negative times', () => {
    const store = createAppStore();
    expect(() => addRecipe(store, pastaInput({ cookMinutes: -5 }))).toThrow();
  });
});

describe('filterableRecipesFromTables', () => {
  it('lists each recipe with its total time, ingredient names and favorite mark', () => {
    const store = createAppStore();
    const deps = testDeps();
    const pasta = addRecipe(
      store,
      pastaInput({ cuisine: 'Italiana', course: 'Plato fuerte', prepMinutes: 5, cookMinutes: 10 }),
      deps,
    );
    const soup = addRecipe(store, pastaInput({ title: 'Sopa', ingredients: [] }), deps);
    toggleFavorite(store, pasta, deps);

    expect(
      filterableRecipesFromTables({
        recipes: store.getTable('recipes'),
        recipeIngredients: store.getTable('recipeIngredients'),
        favorites: store.getTable('favorites'),
      }),
    ).toEqual([
      {
        id: pasta,
        title: 'Pasta con jitomate',
        cuisine: 'Italiana',
        course: 'Plato fuerte',
        totalMinutes: 15,
        ingredientNames: ['pasta', 'sal'],
        favorite: true,
      },
      {
        id: soup,
        title: 'Sopa',
        cuisine: '',
        course: '',
        totalMinutes: null,
        ingredientNames: [],
        favorite: false,
      },
    ]);
  });
});
