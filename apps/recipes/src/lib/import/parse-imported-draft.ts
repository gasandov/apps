import { isRecord, isUnitCode, MISSING_FIELDS, SOURCE_TYPES } from '@apps/shared';

import { emptyDraft, emptyIngredient, type IngredientDraft } from '../recipe-draft';
import type { ImportedDraft } from './import-handoff';

const textOr = (value: unknown, otherwise: string) =>
  typeof value === 'string' ? value : otherwise;
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

function parseIngredient(value: unknown): IngredientDraft[] {
  if (!isRecord(value)) {
    return [];
  }
  const { unit } = value;
  return [
    {
      quantity: textOr(value.quantity, emptyIngredient.quantity),
      unit: typeof unit === 'string' && isUnitCode(unit) ? unit : emptyIngredient.unit,
      name: textOr(value.name, emptyIngredient.name),
      note: textOr(value.note, emptyIngredient.note),
      toTaste: value.toTaste === true,
      ...(value.fixed === true ? { fixed: true } : {}),
    },
  ];
}

/**
 * Reads a draft kept as text. Another version of the app may have written it, just before a deploy,
 * so it keeps all that it understands, and the form gets nothing that it can't show.
 */
export function parseImportedDraft(text: string): ImportedDraft | undefined {
  let kept: unknown;
  try {
    kept = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(kept) || !isRecord(kept.draft)) {
    return undefined;
  }
  const { draft, sourceType } = kept;
  const missing = listOf(kept.missing);
  const blank = emptyDraft();
  const ingredients = listOf(draft.ingredients).flatMap(parseIngredient);
  const steps = listOf(draft.steps).filter((step) => typeof step === 'string');
  return {
    draft: {
      title: textOr(draft.title, blank.title),
      description: textOr(draft.description, blank.description),
      notes: textOr(draft.notes, blank.notes),
      cuisine: textOr(draft.cuisine, blank.cuisine),
      course: textOr(draft.course, blank.course),
      baseServings: textOr(draft.baseServings, blank.baseServings),
      prepMinutes: textOr(draft.prepMinutes, blank.prepMinutes),
      cookMinutes: textOr(draft.cookMinutes, blank.cookMinutes),
      sourceUrl: textOr(draft.sourceUrl, blank.sourceUrl),
      // Imports bring none, and the address of a picked photo dies with the page.
      photoUri: blank.photoUri,
      ingredients: ingredients.length > 0 ? ingredients : blank.ingredients,
      steps: steps.length > 0 ? steps : blank.steps,
    },
    missing: MISSING_FIELDS.filter((field) => missing.includes(field)),
    sourceType: SOURCE_TYPES.find((type) => type === sourceType) ?? 'manual',
  };
}
