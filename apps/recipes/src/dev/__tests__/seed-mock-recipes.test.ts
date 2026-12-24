import { COURSES, courseForRecipe } from '@/lib/menu';
import { createAppStore } from '@/store/create-store';
import { addDish } from '@/store/menus';
import { addRecipe, deleteRecipe, listRecipeIds } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';
import { UNIT_CODES } from '@apps/shared';

import { MOCK_SIZES, mockRecipes } from '../mock-recipes';
import { mockSizeFromText, setMockRecipes } from '../seed-mock-recipes';

describe('mockRecipes', () => {
  it('has enough recipes for the largest set, with different titles', () => {
    expect(mockRecipes).toHaveLength(Math.max(...MOCK_SIZES));
    expect(new Set(mockRecipes.map(({ title }) => title)).size).toBe(mockRecipes.length);
  });

  it('covers every course and unit', () => {
    const courses = new Set(mockRecipes.map(({ course }) => courseForRecipe(course ?? '')));
    const units = new Set(mockRecipes.flatMap((r) => r.ingredients.map(({ unit }) => unit)));
    expect([...courses].sort()).toEqual([...COURSES].sort());
    expect([...units].sort()).toEqual([...UNIT_CODES, null].sort());
  });

  it('reads amounts, units, names and notes', () => {
    const lines = mockRecipes.flatMap(({ ingredients }) => ingredients);
    const find = (name: string, note: string) =>
      lines.find((line) => line.ingredientName === name && line.note === note);
    expect(find('col', 'rallada')).toMatchObject({ quantity: 2, unit: 'cup', scalable: true });
    expect(find('huevo', 'cocido')).toMatchObject({ quantity: 8, unit: null });
    expect(find('sal', 'al gusto')).toMatchObject({ quantity: null, scalable: false });
    expect(lines.filter(({ ingredientName }) => /\d/.test(ingredientName))).toEqual([]);
  });
});

describe('setMockRecipes', () => {
  it.each(MOCK_SIZES)('adds %i recipes once and does not bring deleted ones back', (size) => {
    const store = createAppStore();
    setMockRecipes(store, size);
    expect(store.getRowCount('recipes')).toBe(size);
    deleteRecipe(store, 'mock-1-0');
    deleteRecipe(store, `mock-${size}-0`);
    setMockRecipes(store, size);
    expect(store.getRowCount('recipes')).toBe(size - 2);
  });

  it('switches size by adding or removing only the difference', () => {
    const store = createAppStore();
    setMockRecipes(store, 100, 5000);
    const small = store.getTables();
    store.setCell('recipes', 'mock-1-0', 'title', 'Editada');
    setMockRecipes(store, 500, 5000);
    expect(store.getRowCount('recipes')).toBe(500);
    expect(store.getCell('recipes', 'mock-1-0', 'title')).toBe('Editada');
    setMockRecipes(store, 100, 5000);
    store.setCell('recipes', 'mock-1-0', 'title', mockRecipes[0]?.title ?? '');
    expect(store.getTables()).toEqual(small);
  });

  it('removes the mocks and their menu dishes, and nothing else', () => {
    const store = createAppStore();
    const deps = testDeps();
    const own = addRecipe(store, pastaInput(), deps);
    const dish = {
      weekStart: '2026-12-21',
      day: 0,
      meal: 'lunch',
      course: 'main',
      servings: 4,
      days: 1,
    } as const;
    const ownDish = addDish(store, { ...dish, recipeId: own }, deps);
    const ownContent = store.getTables();
    setMockRecipes(store, 500);
    addDish(store, { ...dish, recipeId: 'mock-500-0' }, deps);
    expect(store.getRowCount('favorites')).toBeGreaterThan(0);

    setMockRecipes(store, 0);
    expect(listRecipeIds(store)).toEqual([own]);
    expect(store.getRowIds('menuItems')).toEqual([ownDish]);
    expect(store.getTables()).toEqual(ownContent);
  });
});

describe('mockSizeFromText', () => {
  it('reads the known sizes and turns mocks off for anything else', () => {
    expect(['100', '500', '1000'].map(mockSizeFromText)).toEqual([100, 500, 1000]);
    expect([undefined, '', '1', 'abc'].map(mockSizeFromText)).toEqual([0, 0, 0, 0]);
  });
});
