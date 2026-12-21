import type { MissingField } from '@apps/shared';

import type { RecipeDraft } from '../recipe-draft';

/**
 * The fields of an imported draft that still need the user's eye. A field the
 * import flagged clears once it is filled; servings clear once the user changes them.
 */
export function fieldsToReview(
  draft: RecipeDraft,
  initial: RecipeDraft,
  flagged: readonly MissingField[],
): readonly MissingField[] {
  const stillMissing: Record<MissingField, boolean> = {
    title: draft.title.trim() === '',
    servings: draft.baseServings === initial.baseServings,
    ingredients: draft.ingredients.every((line) => line.name.trim() === ''),
    steps: draft.steps.every((step) => step.trim() === ''),
  };
  return flagged.filter((field) => stillMissing[field]);
}
