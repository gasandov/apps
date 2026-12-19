import { es } from '@/i18n/es';

export type RecipeDetailsInput = Readonly<{
  cuisine: string;
  course: string;
  prepMinutes: number | null;
  cookMinutes: number | null;
}>;

/** The recipe's total preparation and cooking time: "35 min", or '' when none is set. */
export function recipeTimeLabel({ prepMinutes, cookMinutes }: RecipeDetailsInput) {
  const totalMinutes = (prepMinutes ?? 0) + (cookMinutes ?? 0);
  return totalMinutes > 0 ? es.recipes.minutes(totalMinutes) : '';
}

/** Cuisine and course: "Mexicana · Guarnición"; empty parts are left out. */
export function recipeSubtitle({ cuisine, course }: RecipeDetailsInput) {
  return [cuisine, course].filter((part) => part !== '').join(es.recipes.detailsSeparator);
}

/** Short summary under a recipe's title: "Mexicana · Guarnición · 35 min". */
export function recipeDetails(recipe: RecipeDetailsInput) {
  return [recipeSubtitle(recipe), recipeTimeLabel(recipe)]
    .filter((part) => part !== '')
    .join(es.recipes.detailsSeparator);
}
