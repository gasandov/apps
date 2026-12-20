import { mealOutKey, type MenuDish } from '@/lib/menu';

import {
  buildPreferences,
  itemsForEmptyMeals,
  MAX_MENU_INGREDIENTS,
  MAX_MENU_RECIPES,
  MAX_MENU_TEXT,
  occupiedMeals,
  toMenuRecipes,
} from '../menu-plan';
import type { MenuRecipe } from '../types';

const recipe = (id: string, over: Partial<MenuRecipe> = {}): MenuRecipe => ({
  id,
  title: 'Sopa',
  cuisine: 'Mexicana',
  course: 'Sopa',
  servings: 4,
  ingredients: ['agua'],
  ...over,
});

const dish = (over: Partial<MenuDish>): MenuDish => ({
  id: 'd',
  day: 0,
  meal: 'lunch',
  course: 'main',
  servings: 4,
  days: 1,
  recipeId: 'r',
  title: 'T',
  photoUri: '',
  ...over,
});

describe('toMenuRecipes', () => {
  it('keeps at most 80 recipes', () => {
    const many = Array.from({ length: 90 }, (_, i) => recipe(`r${i}`));
    expect(toMenuRecipes(many)).toHaveLength(MAX_MENU_RECIPES);
  });

  it('trims and limits text and ingredients', () => {
    const [result] = toMenuRecipes([
      recipe('a', {
        title: `  ${'x'.repeat(300)}  `,
        ingredients: Array.from({ length: 40 }, (_, i) => `i${i}`),
      }),
    ]);
    expect(result?.title).toHaveLength(MAX_MENU_TEXT);
    expect(result?.ingredients).toHaveLength(MAX_MENU_INGREDIENTS);
  });
});

describe('buildPreferences', () => {
  it('plans all seven days with the chosen meals, servings and cuisines', () => {
    const prefs = buildPreferences({ meals: ['lunch'], servings: 3, cuisines: ['Italiana'] });
    expect(prefs.days).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(prefs).toMatchObject({ meals: ['lunch'], servings: 3, cuisines: ['Italiana'] });
  });
});

describe('itemsForEmptyMeals', () => {
  it('drops dishes on meals that have a dish, its leftover days, or «Comemos fuera»', () => {
    const occupied = occupiedMeals([dish({ day: 1, days: 2 })], new Set([mealOutKey(4, 'lunch')]));
    const items = [0, 1, 2, 3, 4].map((day) => ({
      day,
      meal: 'lunch' as const,
      recipeId: 'r',
      servings: 2,
    }));
    expect(itemsForEmptyMeals(items, occupied).map((item) => item.day)).toEqual([0, 3]);
  });

  it('keeps a dinner when only the lunch is taken', () => {
    const occupied = occupiedMeals([dish({ day: 0 })], new Set());
    const items = [{ day: 0, meal: 'dinner' as const, recipeId: 'r', servings: 2 }];
    expect(itemsForEmptyMeals(items, occupied)).toHaveLength(1);
  });
});
