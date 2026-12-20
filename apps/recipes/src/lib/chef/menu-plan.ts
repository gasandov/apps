import { type Meal, mealOutKey, type MenuDish } from '@/lib/menu';
import { DAYS_IN_WEEK } from '@/lib/week';

import type { MenuItem, MenuPreferences, MenuRecipe } from './types';

/** Limits of POST /chef/menu (apps/recipes-api/src/chef/menu.ts); the API rejects more. */
export const MAX_MENU_RECIPES = 80;
export const MAX_MENU_INGREDIENTS = 30;
export const MAX_MENU_TEXT = 200;

function clip(text: string): string {
  return text.trim().slice(0, MAX_MENU_TEXT);
}

/** The saved recipes as the API takes them: at most 80, with trimmed text and at most 30 ingredient names each. */
export function toMenuRecipes(recipes: readonly MenuRecipe[]): MenuRecipe[] {
  return recipes.slice(0, MAX_MENU_RECIPES).map((recipe) => ({
    ...recipe,
    title: clip(recipe.title),
    cuisine: clip(recipe.cuisine),
    course: clip(recipe.course),
    ingredients: recipe.ingredients.slice(0, MAX_MENU_INGREDIENTS).map(clip),
  }));
}

/** What the CHEF form asks for. */
export type MenuChoices = Readonly<{
  meals: readonly Meal[];
  servings: number;
  /** Empty means CHEF varies the cuisines; any chosen cuisine is a strict rule. */
  cuisines: readonly string[];
}>;

/** The whole week is always planned; the form only chooses meals, servings and cuisines. */
export function buildPreferences({ meals, servings, cuisines }: MenuChoices): MenuPreferences {
  return {
    days: Array.from({ length: DAYS_IN_WEEK }, (_, day) => day),
    meals,
    servings,
    cuisines,
    restrictions: [],
    note: '',
  };
}

/** The meals of the week that already have a dish or «Comemos fuera», as `mealOutKey` keys. */
export function occupiedMeals(
  dishes: readonly MenuDish[],
  mealsOut: ReadonlySet<string>,
): Set<string> {
  const keys = new Set(mealsOut);
  for (const dish of dishes) {
    for (let day = dish.day; day < dish.day + dish.days; day++) {
      keys.add(mealOutKey(day, dish.meal));
    }
  }
  return keys;
}

/** CHEF's dishes that land on meals still empty, for "fill the gaps". */
export function itemsForEmptyMeals(
  items: readonly MenuItem[],
  occupied: ReadonlySet<string>,
): MenuItem[] {
  return items.filter((item) => !occupied.has(mealOutKey(item.day, item.meal)));
}
