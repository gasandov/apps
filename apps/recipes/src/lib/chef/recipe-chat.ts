import { ingredientText } from '@/lib/ingredient-text';
import { scaleIngredients } from '@/lib/scaling';
import type { Recipe } from '@/store/recipes';

import type { ChatRecipe } from './types';

/** The API's limits for the recipe it is asked about (apps/recipes-api/src/chef/recipe-chat.ts). */
export const MAX_RECIPE_LINES = 60;
export const MAX_LINE_LENGTH = 500;

/**
 * The recipe as CHEF gets it, at the servings the user is looking at.
 * Lines are cut to the API's limits so a long recipe never makes a question fail.
 */
export function toChatRecipe(recipe: Recipe, servings: number): ChatRecipe {
  const lines = (items: readonly string[]) =>
    items
      .map((item) => item.trim().slice(0, MAX_LINE_LENGTH))
      .filter((item) => item !== '')
      .slice(0, MAX_RECIPE_LINES);
  const ingredients = scaleIngredients(recipe.ingredients, recipe.baseServings, servings).map(
    (line) => (line.note === '' ? ingredientText(line) : `${ingredientText(line)} (${line.note})`),
  );
  return {
    title: recipe.title,
    servings,
    ingredients: lines(ingredients),
    steps: lines(recipe.steps),
  };
}
