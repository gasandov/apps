import { es } from '@/i18n/es';
import type { IngredientLine } from '@/store/recipes';

import { formatAmount } from './format-amount';

/**
 * One ingredient line as shown in a recipe, e.g. "500 g de pasta corta",
 * "2 huevos" or "sal". The note ("picado", "al gusto") is shown separately.
 */
export function ingredientText({ quantity, unit, ingredientName }: IngredientLine): string {
  if (quantity === null) {
    return ingredientName;
  }
  const amount = formatAmount({ quantity, unit });
  return unit === null
    ? es.recipeDetail.ingredientCount(amount, ingredientName)
    : es.recipeDetail.ingredientWithUnit(amount, ingredientName);
}

/**
 * An ingredient split for an aligned list: the amount ("500 g", "2", or ''
 * when the recipe gives none) and the name ("pasta corta").
 */
export function ingredientParts({ quantity, unit, ingredientName }: IngredientLine) {
  return {
    amount: quantity === null ? '' : formatAmount({ quantity, unit }),
    name: ingredientName,
  };
}
