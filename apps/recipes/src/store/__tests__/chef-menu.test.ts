import { applyChefMenu, menuRecipesFromStore } from '../chef-menu';
import { createAppStore } from '../create-store';
import { menuIdForWeek, setMealOut } from '../menus';
import { addRecipe } from '../recipes';
import { pastaInput, testDeps } from './helpers';

const WEEK = '2026-12-21';

function setup() {
  const store = createAppStore();
  const deps = testDeps();
  const recipeId = addRecipe(store, pastaInput(), deps);
  return { store, recipeId, deps };
}

const item = (recipeId: string, day: number, servings = 2) => ({
  day,
  meal: 'lunch' as const,
  recipeId,
  servings,
});

function weekDishes(store: ReturnType<typeof createAppStore>) {
  return Object.values(store.getTable('menuItems')).filter(
    (row) => row.menuId === menuIdForWeek(WEEK),
  );
}

describe('menuRecipesFromStore', () => {
  it('lists recipes with cuisine, servings and ingredient names in order', () => {
    const { store, recipeId } = setup();
    const [recipe] = menuRecipesFromStore(store);
    expect(recipe?.id).toBe(recipeId);
    expect(recipe?.servings).toBe(4);
    expect(recipe?.ingredients.length).toBeGreaterThan(0);
  });
});

describe('applyChefMenu', () => {
  it('adds one-day dishes with the recipe course and marks the week as CHEF’s', () => {
    const { store, recipeId, deps } = setup();
    const added = applyChefMenu(
      store,
      WEEK,
      [item(recipeId, 0), item(recipeId, 1, 3)],
      'replace',
      deps,
    );
    expect(added).toBe(2);
    expect(weekDishes(store).map((row) => row.days)).toEqual([1, 1]);
    expect(store.getCell('menus', menuIdForWeek(WEEK), 'generatedBy')).toBe('chef');
  });

  it('replace removes the week’s earlier dishes', () => {
    const { store, recipeId, deps } = setup();
    applyChefMenu(store, WEEK, [item(recipeId, 0), item(recipeId, 1)], 'replace', deps);
    applyChefMenu(store, WEEK, [item(recipeId, 5)], 'replace', deps);
    expect(weekDishes(store).map((row) => row.day)).toEqual([5]);
  });

  it('fill keeps earlier dishes and leaves a user week as the user’s', () => {
    const { store, recipeId, deps } = setup();
    store.setRow('menus', menuIdForWeek(WEEK), { weekStart: WEEK, generatedBy: 'user' });
    store.setRow('menuItems', 'old', {
      menuId: menuIdForWeek(WEEK),
      day: 0,
      meal: 'lunch',
      course: 'main',
      recipeId,
      servings: 4,
      days: 1,
    });
    applyChefMenu(store, WEEK, [item(recipeId, 3)], 'fill', deps);
    expect(weekDishes(store)).toHaveLength(2);
    expect(store.getCell('menus', menuIdForWeek(WEEK), 'generatedBy')).toBe('user');
  });

  it('skips deleted recipes and clears «Comemos fuera» on planned meals', () => {
    const { store, recipeId, deps } = setup();
    setMealOut(store, WEEK, 2, 'lunch', true);
    const added = applyChefMenu(store, WEEK, [item('gone', 0), item(recipeId, 2)], 'replace', deps);
    expect(added).toBe(1);
    expect(Object.keys(store.getTable('mealsOut'))).toHaveLength(0);
  });

  it('keeps servings inside the allowed range', () => {
    const { store, recipeId, deps } = setup();
    applyChefMenu(store, WEEK, [item(recipeId, 0, 0), item(recipeId, 1, 500)], 'replace', deps);
    expect(weekDishes(store).map((row) => row.servings)).toEqual([1, 99]);
  });
});
