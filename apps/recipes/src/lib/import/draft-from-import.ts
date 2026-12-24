import type { RecipeImportDraft } from '@apps/shared';

import {
  emptyDraft,
  emptyIngredient,
  formUnit,
  quantityText,
  type RecipeDraft,
} from '../recipe-draft';

function numberText(value: number | null): string {
  return value === null ? '' : String(value);
}

/** Fills the recipe form from an imported draft; the user reviews and saves it. */
export function recipeDraftFromImport(draft: RecipeImportDraft, sourceUrl: string): RecipeDraft {
  const blank = emptyDraft();
  return {
    ...blank,
    title: draft.title,
    notes: draft.notes,
    baseServings: draft.servings === null ? blank.baseServings : String(draft.servings),
    prepMinutes: numberText(draft.prepMinutes),
    cookMinutes: numberText(draft.cookMinutes),
    sourceUrl,
    ingredients:
      draft.ingredients.length > 0
        ? draft.ingredients.map((line) => ({
            ...emptyIngredient,
            quantity: line.quantity === null ? '' : quantityText(line.quantity),
            unit: formUnit(line.quantity, line.unit),
            name: line.name,
            note: line.note,
          }))
        : blank.ingredients,
    steps: draft.steps.length > 0 ? draft.steps : blank.steps,
  };
}
