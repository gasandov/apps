import {
  isUnitCode,
  MISSING_FIELDS,
  type DraftIngredient,
  type MissingField,
  type RecipeImportDraft,
  type UnitCode,
} from '@apps/shared';

import {
  MEALS,
  type ChatReply,
  type CookPick,
  type CookReply,
  type ImportResult,
  type MenuItem,
  type MenuReply,
  type Meal,
  type Usage,
} from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMeal(value: unknown): value is Meal {
  return MEALS.some((meal) => meal === value);
}

function parseItem(raw: unknown): MenuItem | undefined {
  if (!isRecord(raw)) return undefined;
  const { day, meal, recipeId, servings } = raw;
  if (
    typeof day !== 'number' ||
    !isMeal(meal) ||
    typeof recipeId !== 'string' ||
    typeof servings !== 'number'
  ) {
    return undefined;
  }
  return { day, meal, recipeId, servings };
}

/** The chat reply text, or undefined when the body is not what the API promises. */
export function parseChatReply(raw: unknown, remaining: number | undefined): ChatReply | undefined {
  if (!isRecord(raw) || typeof raw.reply !== 'string') return undefined;
  return { reply: raw.reply, remaining };
}

export function parseMenuReply(raw: unknown): MenuReply | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.items) || typeof raw.note !== 'string') return undefined;
  const items: MenuItem[] = [];
  for (const entry of raw.items) {
    const item = parseItem(entry);
    if (!item) return undefined;
    items.push(item);
  }
  const repeated = Array.isArray(raw.repeated)
    ? raw.repeated.filter((id): id is string => typeof id === 'string')
    : [];
  return { items, note: raw.note, repeated };
}

export function parseUsage(raw: unknown): Usage | undefined {
  if (!isRecord(raw) || typeof raw.remaining !== 'number' || typeof raw.limit !== 'number') {
    return undefined;
  }
  return { remaining: raw.remaining, limit: raw.limit };
}

/** The text of a /import/transcribe reply; undefined when the reply has no text field. */
export function parseTranscript(raw: unknown): string | undefined {
  return isRecord(raw) && typeof raw.text === 'string' ? raw.text : undefined;
}

export function parseCookReply(raw: unknown): CookReply | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.picks)) return undefined;
  const picks: CookPick[] = [];
  for (const entry of raw.picks) {
    if (!isRecord(entry) || typeof entry.recipeId !== 'string' || typeof entry.tip !== 'string') {
      return undefined;
    }
    picks.push({ recipeId: entry.recipeId, tip: entry.tip });
  }
  return { picks };
}

function numberOrNull(value: unknown): number | null | undefined {
  if (value === null) return null;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function unitOrNull(value: unknown): UnitCode | null | undefined {
  if (value === null) return null;
  return typeof value === 'string' && isUnitCode(value) ? value : undefined;
}

function parseDraftIngredient(raw: unknown): DraftIngredient | undefined {
  if (!isRecord(raw) || typeof raw.name !== 'string' || typeof raw.note !== 'string') {
    return undefined;
  }
  const quantity = numberOrNull(raw.quantity);
  const unit = unitOrNull(raw.unit);
  if (quantity === undefined || unit === undefined) return undefined;
  return { quantity, unit, name: raw.name, note: raw.note };
}

function parseImportDraft(raw: unknown): RecipeImportDraft | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.title !== 'string' ||
    !Array.isArray(raw.ingredients) ||
    !Array.isArray(raw.steps)
  ) {
    return undefined;
  }
  const servings = numberOrNull(raw.servings);
  const prepMinutes = numberOrNull(raw.prepMinutes);
  const cookMinutes = numberOrNull(raw.cookMinutes);
  const ingredients = raw.ingredients.map(parseDraftIngredient);
  const steps = raw.steps.filter((step): step is string => typeof step === 'string');
  if (
    servings === undefined ||
    prepMinutes === undefined ||
    cookMinutes === undefined ||
    ingredients.some((ingredient) => ingredient === undefined) ||
    steps.length !== raw.steps.length
  ) {
    return undefined;
  }
  return {
    title: raw.title,
    servings,
    prepMinutes,
    cookMinutes,
    ingredients: ingredients.filter((ingredient) => ingredient !== undefined),
    steps,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
  };
}

function isMissingField(value: unknown): value is MissingField {
  return MISSING_FIELDS.some((field) => field === value);
}

/** An import reply (/import/*), or undefined when the body is not what the API promises. */
export function parseImportResult(raw: unknown): ImportResult | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw.status === 'none') return { status: 'none', draft: null, missing: [] };
  const draft = parseImportDraft(raw.draft);
  if (!draft) return undefined;
  if (raw.status === 'complete') return { status: 'complete', draft, missing: [] };
  if (raw.status === 'partial' && Array.isArray(raw.missing)) {
    return { status: 'partial', draft, missing: raw.missing.filter(isMissingField) };
  }
  return undefined;
}
