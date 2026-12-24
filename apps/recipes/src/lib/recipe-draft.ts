import { es } from '@/i18n/es';
import type { IngredientLine, Recipe, RecipeInput } from '@/store/recipes';

import { formatQuantity } from './format-amount';
import { ingredientParts, ingredientText } from './ingredient-text';
import { parseQuantity } from './parse-quantity';
import { MAX_SERVINGS, MIN_SERVINGS } from './servings';
import { isWebUrl } from './web-url';
import type { UnitCode } from '@apps/shared';

/** One ingredient row as typed in the form. */
export type IngredientDraft = Readonly<{
  quantity: string;
  unit: UnitCode | null;
  name: string;
  note: string;
  /** "Al gusto": no quantity, and it doesn't change with servings. */
  toTaste: boolean;
  /**
   * A saved line with a quantity that must not change with servings (e.g. from an
   * import). The form doesn't edit this; it is kept so saving doesn't make it scale.
   */
  fixed?: boolean;
}>;

/** The recipe form's fields, as text the user types. */
export type RecipeDraft = Readonly<{
  title: string;
  description: string;
  notes: string;
  cuisine: string;
  course: string;
  baseServings: string;
  prepMinutes: string;
  cookMinutes: string;
  sourceUrl: string;
  /** The saved photo, a photo just picked (not yet kept), or '' for none. */
  photoUri: string;
  ingredients: readonly IngredientDraft[];
  steps: readonly string[];
}>;

export type DraftField = 'title' | 'baseServings' | 'prepMinutes' | 'cookMinutes' | 'sourceUrl';

/** Spanish error messages by field, and by row index for ingredients. */
export type DraftErrors = Readonly<{
  fields: Readonly<Partial<Record<DraftField, string>>>;
  ingredients: Readonly<Partial<Record<number, string>>>;
}>;

export type ParseResult =
  Readonly<{ ok: true; input: RecipeInput }> | Readonly<{ ok: false; errors: DraftErrors }>;

export const emptyIngredient: IngredientDraft = {
  quantity: '',
  unit: null,
  name: '',
  note: '',
  toTaste: false,
};

export function emptyDraft(): RecipeDraft {
  return {
    title: '',
    description: '',
    notes: '',
    cuisine: '',
    course: '',
    baseServings: '4',
    prepMinutes: '',
    cookMinutes: '',
    sourceUrl: '',
    photoUri: '',
    ingredients: [emptyIngredient],
    steps: [''],
  };
}

/** Whether the user changed anything in the form. */
export function draftChanged(draft: RecipeDraft, initial: RecipeDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(initial);
}

/** Shows a saved quantity without losing precision (⅓ stays 0.333…, not 0.33). */
export function quantityText(quantity: number): string {
  const formatted = formatQuantity(quantity);
  return parseQuantity(formatted) === quantity ? formatted : String(quantity);
}

/**
 * The unit the form shows for a saved or imported line. An amount without a
 * unit ("2 huevos") is counted in pieces; no amount and no unit stays unchosen.
 */
export function formUnit(quantity: number | null, unit: UnitCode | null): UnitCode | null {
  return unit ?? (quantity === null ? null : 'piece');
}

/** Reads a whole number of zero or more ("4", not "8/2" or "4.0"). */
function parseWholeNumber(text: string): number | null {
  const value = text.trim();
  return /^\d+$/.test(value) ? Number(value) : null;
}

function minutesText(minutes: number | null): string {
  return minutes === null ? '' : String(minutes);
}

/** Fills the form from a saved recipe, for Editar receta. */
export function draftFromRecipe(recipe: Recipe): RecipeDraft {
  return {
    title: recipe.title,
    description: recipe.description,
    notes: recipe.notes,
    cuisine: recipe.cuisine,
    course: recipe.course,
    baseServings: String(recipe.baseServings),
    prepMinutes: minutesText(recipe.prepMinutes),
    cookMinutes: minutesText(recipe.cookMinutes),
    sourceUrl: recipe.sourceUrl,
    photoUri: recipe.photoUri,
    ingredients:
      recipe.ingredients.length > 0
        ? recipe.ingredients.map((line) => ({
            quantity: line.quantity === null ? '' : quantityText(line.quantity),
            unit: formUnit(line.quantity, line.unit),
            name: line.ingredientName,
            note: line.note,
            toTaste: !line.scalable && line.quantity === null,
            ...(!line.scalable && line.quantity !== null ? { fixed: true } : {}),
          }))
        : [emptyIngredient],
    steps: recipe.steps.length > 0 ? recipe.steps : [''],
  };
}

export function isBlankIngredient(row: IngredientDraft): boolean {
  return row.name.trim() === '' && row.quantity.trim() === '' && row.note.trim() === '';
}

/** One line for a closed ingredient row, e.g. "2 tazas de harina" or "sal (al gusto)"; '' when blank. */
export function ingredientSummary(row: IngredientDraft): string {
  const name = row.name.trim();
  if (row.toTaste) {
    return name === '' ? '' : es.recipeForm.toTasteSummary(name);
  }
  const line: IngredientLine = {
    quantity: parseQuantity(row.quantity),
    unit: row.unit,
    ingredientName: name,
    note: '',
    scalable: true,
  };
  return name === '' ? ingredientParts(line).amount : ingredientText(line);
}

function parseMinutes(text: string): number | null | 'invalid' {
  if (text.trim() === '') {
    return null;
  }
  return parseWholeNumber(text) ?? 'invalid';
}

function parseIngredient(row: IngredientDraft): IngredientLine | string {
  if (row.name.trim() === '') {
    return es.recipeForm.errors.ingredientName;
  }
  if (row.toTaste) {
    return {
      quantity: null,
      unit: null,
      ingredientName: row.name.trim(),
      note: row.note.trim(),
      scalable: false,
    };
  }
  if (row.unit === null) {
    return es.recipeForm.errors.ingredientUnit;
  }
  const quantity = parseQuantity(row.quantity);
  if (quantity === null) {
    return es.recipeForm.errors.ingredientQuantity;
  }
  return {
    quantity,
    unit: row.unit,
    ingredientName: row.name.trim(),
    note: row.note.trim(),
    scalable: row.fixed !== true,
  };
}

/**
 * Checks the form and turns it into a recipe to save. Blank ingredient rows
 * and blank steps are left out. Errors are Spanish messages to show next to
 * each field.
 */
export function parseDraft(draft: RecipeDraft): ParseResult {
  const fields: Partial<Record<DraftField, string>> = {};
  const ingredientErrors: Partial<Record<number, string>> = {};

  if (draft.title.trim() === '') {
    fields.title = es.recipeForm.errors.title;
  }
  const baseServings = parseWholeNumber(draft.baseServings);
  if (baseServings === null || baseServings < MIN_SERVINGS || baseServings > MAX_SERVINGS) {
    fields.baseServings = es.recipeForm.errors.baseServings;
  }
  const prepMinutes = parseMinutes(draft.prepMinutes);
  if (prepMinutes === 'invalid') {
    fields.prepMinutes = es.recipeForm.errors.minutes;
  }
  const cookMinutes = parseMinutes(draft.cookMinutes);
  if (cookMinutes === 'invalid') {
    fields.cookMinutes = es.recipeForm.errors.minutes;
  }
  const sourceUrl = draft.sourceUrl.trim();
  if (sourceUrl !== '' && !isWebUrl(sourceUrl)) {
    fields.sourceUrl = es.recipeForm.errors.sourceUrl;
  }

  const ingredients: IngredientLine[] = [];
  draft.ingredients.forEach((row, index) => {
    if (isBlankIngredient(row)) {
      return;
    }
    const line = parseIngredient(row);
    if (typeof line === 'string') {
      ingredientErrors[index] = line;
    } else {
      ingredients.push(line);
    }
  });

  if (
    Object.keys(fields).length > 0 ||
    Object.keys(ingredientErrors).length > 0 ||
    baseServings === null ||
    prepMinutes === 'invalid' ||
    cookMinutes === 'invalid'
  ) {
    return { ok: false, errors: { fields, ingredients: ingredientErrors } };
  }

  return {
    ok: true,
    input: {
      title: draft.title.trim(),
      description: draft.description.trim(),
      notes: draft.notes.trim(),
      cuisine: draft.cuisine.trim(),
      course: draft.course.trim(),
      baseServings,
      prepMinutes,
      cookMinutes,
      sourceUrl,
      photoUri: draft.photoUri,
      ingredients,
      steps: draft.steps.map((step) => step.trim()).filter((step) => step !== ''),
    },
  };
}

/**
 * The form doesn't edit where the recipe came from, so an edit keeps the
 * saved value instead of resetting it.
 */
export function keepSavedFields(input: RecipeInput, saved: Recipe): RecipeInput {
  return { ...input, sourceType: saved.sourceType };
}
