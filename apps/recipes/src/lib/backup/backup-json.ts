import { isRecord, isUnitCode, SOURCE_TYPES } from '@apps/shared';

import { type Meal, MEALS } from '@/lib/menu';
import { isWebUrl } from '@/lib/web-url';
import { isWeekStart } from '@/lib/week';
import { type DishPlacement, validatePlacement } from '@/store/menus';
import { type IngredientLine, type Recipe, validateRecipe } from '@/store/recipes';
import { MOCK_ID_PREFIX } from '@/store/synced-data';

import { BACKUP_LIMITS } from './limits';

/**
 * The text of a backup (decision 0030), `recetas.json` in the ZIP. People may open
 * it, so it has dates they can read and says what each thing is.
 *
 * A change that this reader would misread needs a new version, and the reader must
 * still take the older ones. A new optional field needs none.
 */

const FORMAT = 'recipes-backup';
const VERSION = 1;

/** Names inside the ZIP. They are part of the format, so they aren't in the translations. */
export const RECIPES_PATH = 'recetas.json';
export const PHOTO_FOLDER = 'fotos/';

export type BackupRecipe = Omit<Recipe, 'photoUri' | 'ingredients' | 'steps'> &
  Readonly<{
    /** Path of the photo in the ZIP. */
    photo?: string;
    /** A photo that is a link to the web, as some imports have. */
    photoUrl?: string;
    /** When the person picked that photo or link. A file of before this doesn't say it. */
    photoPickedAt?: number;
    /** When it was marked as a favorite, if it is one. */
    favoriteAt?: number;
    /** When it was deleted, if it is in «Eliminadas recientemente». */
    deletedAt?: number;
    /** The lines and steps keep their ids, so that two devices don't end up with each one twice. */
    ingredients: readonly (IngredientLine & Readonly<{ id: string }>)[];
    steps: readonly Readonly<{ id: string; text: string }>[];
  }>;

export type BackupDish = DishPlacement & Readonly<{ id: string; recipeId: string }>;

export type BackupMealOut = Readonly<{ day: number; meal: Meal }>;

/** An item added by hand to the week's grocery list. */
export type BackupExtra = Readonly<{
  id: string;
  name: string;
  quantity: number | null;
  unit: IngredientLine['unit'];
  checked: boolean;
  cleared: boolean;
}>;

export type BackupWeek = Readonly<{
  weekStart: string;
  dishes: readonly BackupDish[];
  mealsOut: readonly BackupMealOut[];
  extras: readonly BackupExtra[];
}>;

export type BackupData = Readonly<{
  createdAt: number;
  recipes: readonly BackupRecipe[];
  weeks: readonly BackupWeek[];
}>;

/** Something that was left out, and the recipe or week that it is about. */
export type BackupProblem = Readonly<{
  /**
   * - `recipe`: it is damaged.
   * - `duplicate`: the file has it twice, and the most recent one counts.
   * - `photo`: missing or damaged. The recipe itself is fine.
   * - `cloudPhoto`: another device picked it, and this one hasn't downloaded it.
   * - `leftPhoto`: the same, of a space that this device left.
   * - `week`: something in the menu of the week that starts on `name`.
   */
  kind: 'recipe' | 'duplicate' | 'photo' | 'cloudPhoto' | 'leftPhoto' | 'week';
  /** The recipe's title, or '' if not even that can be read. */
  name: string;
}>;

export type ParsedBackup =
  | Readonly<{ ok: true; data: BackupData; problems: readonly BackupProblem[] }>
  | Readonly<{ ok: false; problem: 'notBackup' | 'newerVersion' | 'tooBig' }>;

/** The last moment that a date can hold. */
const MAX_TIME = 8.64e15;

/** A date as text. A saved one that makes no sense counts as the oldest. */
function dateText(time: number): string {
  return new Date(Math.abs(time) <= MAX_TIME ? time : 0).toISOString();
}

/** How many rows of the store the data takes. */
export function countRows({ recipes, weeks }: BackupData): number {
  const inRecipes = recipes.map(({ ingredients, steps }) => 1 + ingredients.length + steps.length);
  const inWeeks = weeks.map(
    ({ dishes, mealsOut, extras }) => 1 + dishes.length + mealsOut.length + extras.length,
  );
  return [...inRecipes, ...inWeeks].reduce((sum, rows) => sum + rows, 0);
}

export function backupToJson({ createdAt, recipes, weeks }: BackupData): string {
  const content = {
    format: FORMAT,
    version: VERSION,
    createdAt: dateText(createdAt),
    recipes: recipes.map((recipe) => ({
      ...recipe,
      createdAt: dateText(recipe.createdAt),
      updatedAt: dateText(recipe.updatedAt),
      photoPickedAt:
        recipe.photoPickedAt === undefined ? undefined : dateText(recipe.photoPickedAt),
      favoriteAt: recipe.favoriteAt === undefined ? undefined : dateText(recipe.favoriteAt),
      deletedAt: recipe.deletedAt === undefined ? undefined : dateText(recipe.deletedAt),
    })),
    weeks,
  };
  return JSON.stringify(content, undefined, 1);
}

type Fields = Readonly<Record<string, unknown>>;

/** Why one part of the file can't be used. Never leaves this module. */
class WrongFieldError extends Error {}

function check<Value>(value: unknown, isRight: (value: unknown) => value is Value): Value {
  if (!isRight(value)) {
    throw new WrongFieldError();
  }
  return value;
}

const isText = (value: unknown) => typeof value === 'string';
const isBoolean = (value: unknown) => typeof value === 'boolean';
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isNumberOrNull = (value: unknown): value is number | null =>
  value === null || isNumber(value);
const isMeal = (value: unknown): value is Meal => MEALS.some((meal) => meal === value);
const isUnitOrNull = (value: unknown): value is IngredientLine['unit'] =>
  value === null || (typeof value === 'string' && isUnitCode(value));
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value);

/**
 * Ids are UUIDs, or words joined by dashes, as those of the samples. The dash also
 * keeps out the names of an object's own methods. Mock recipes never sync, so
 * nothing of the person can have an id like theirs.
 */
const isId = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[a-z\d]+-[\w-]{1,200}$/i.test(value) &&
  !value.startsWith(MOCK_ID_PREFIX);

function parseDate(value: unknown): number {
  const time = Date.parse(check(value, isText));
  return check(time, isNumber);
}

/** A date to compare. One that can't be read counts as the oldest, so it never wins over anything. */
function parseDateOrOldest(value: unknown): number {
  const time = typeof value === 'string' ? Date.parse(value) : 0;
  return Number.isFinite(time) ? Math.max(0, time) : 0;
}

const parseLines = <Line>(value: unknown, parse: (fields: Fields) => Line): Line[] =>
  check(value, isList).map((line) => parse(check(line, isRecord)));

function parseIngredient(fields: Fields) {
  return {
    id: check(fields.id, isId),
    quantity: check(fields.quantity, isNumberOrNull),
    unit: check(fields.unit, isUnitOrNull),
    ingredientName: check(fields.ingredientName, isText),
    note: check(fields.note ?? '', isText),
    scalable: check(fields.scalable, isBoolean),
  };
}

/** Throws if anything in it is wrong. */
function parseRecipe(fields: Fields): BackupRecipe {
  const { photo, photoUrl, photoPickedAt, favoriteAt, deletedAt } = fields;
  const text = (id: string) => check(fields[id] ?? '', isText);
  const updatedAt = parseDateOrOldest(fields.updatedAt);
  const recipe: BackupRecipe = {
    id: check(fields.id, isId),
    title: text('title').trim(),
    description: text('description'),
    notes: text('notes'),
    cuisine: text('cuisine'),
    course: text('course'),
    baseServings: check(fields.baseServings, isNumber),
    prepMinutes: check(fields.prepMinutes ?? null, isNumberOrNull),
    cookMinutes: check(fields.cookMinutes ?? null, isNumberOrNull),
    sourceUrl: isWebUrl(text('sourceUrl')) ? text('sourceUrl') : '',
    sourceType: SOURCE_TYPES.find((type) => type === fields.sourceType) ?? 'manual',
    createdAt: Math.min(parseDateOrOldest(fields.createdAt), updatedAt),
    updatedAt,
    ingredients: parseLines(fields.ingredients, parseIngredient),
    steps: parseLines(fields.steps, (step) => ({
      id: check(step.id, isId),
      text: check(step.text, isText),
    })),
    ...(typeof photo === 'string' && { photo }),
    ...(typeof photoUrl === 'string' && isWebUrl(photoUrl) && { photoUrl }),
    ...(photoPickedAt !== undefined && { photoPickedAt: parseDateOrOldest(photoPickedAt) }),
    ...(favoriteAt !== undefined && { favoriteAt: parseDateOrOldest(favoriteAt) }),
    // Whatever it says, the recipe was deleted: it must never show as a normal one. 0 is no date.
    ...(deletedAt !== undefined &&
      deletedAt !== null && { deletedAt: Math.max(1, parseDateOrOldest(deletedAt)) }),
  };
  validateRecipe({ ...recipe, ingredients: [...recipe.ingredients], steps: [] });
  return recipe;
}

function parseDish(fields: Fields): BackupDish {
  const dish = {
    id: check(fields.id, isId),
    recipeId: check(fields.recipeId, isId),
    day: check(fields.day, isNumber),
    meal: check(fields.meal, isMeal),
    course: check(fields.course, isText),
    servings: check(fields.servings, isNumber),
    days: check(fields.days, isNumber),
  };
  validatePlacement(dish);
  return dish;
}

function parseMealOut(fields: Fields): BackupMealOut {
  const mark = { day: check(fields.day, isNumber), meal: check(fields.meal, isMeal) };
  validatePlacement({ ...mark, days: 1, servings: 1, course: mark.meal });
  return mark;
}

function parseExtra(fields: Fields): BackupExtra {
  const name = check(fields.name, isText).trim();
  const quantity = check(fields.quantity, isNumberOrNull);
  if (name === '' || (quantity !== null && quantity <= 0)) {
    throw new WrongFieldError();
  }
  return {
    id: check(fields.id, isId),
    name,
    quantity,
    unit: check(fields.unit, isUnitOrNull),
    checked: check(fields.checked, isBoolean),
    cleared: check(fields.cleared, isBoolean),
  };
}

/** What `parse` returns, or undefined if it throws: any error here is about the file. */
function attempt<Result>(parse: () => Result): Result | undefined {
  try {
    return parse();
  } catch {
    return undefined;
  }
}

/** Whether a recipe of this device could be read back from a backup. */
export function canRestoreRecipe(recipe: BackupRecipe): boolean {
  const {
    createdAt,
    updatedAt,
    photoPickedAt: _photoPickedAt,
    favoriteAt: _favoriteAt,
    deletedAt: _deletedAt,
    ...fields
  } = recipe;
  const dates = { createdAt: dateText(createdAt), updatedAt: dateText(updatedAt) };
  return attempt(() => parseRecipe({ ...fields, ...dates })) !== undefined;
}

function parseRecipes(values: readonly unknown[], report: (problem: BackupProblem) => void) {
  const recipes = new Map<string, BackupRecipe>();
  for (const value of values) {
    const fields = isRecord(value) ? value : {};
    const name = typeof fields.title === 'string' ? fields.title : '';
    const recipe = attempt(() => parseRecipe(fields));
    if (recipe === undefined) {
      report({ kind: 'recipe', name });
      continue;
    }
    const other = recipes.get(recipe.id);
    if (other !== undefined) {
      report({ kind: 'duplicate', name });
    }
    const isBetter =
      recipe.updatedAt === other?.updatedAt
        ? other.deletedAt !== undefined && recipe.deletedAt === undefined
        : recipe.updatedAt > (other?.updatedAt ?? -1);
    if (isBetter) {
      recipes.set(recipe.id, recipe);
    }
  }
  return [...recipes.values()];
}

function parseWeek(value: unknown, report: (problem: BackupProblem) => void) {
  const fields = isRecord(value) ? value : {};
  const { weekStart } = fields;
  if (typeof weekStart !== 'string' || !isWeekStart(weekStart)) {
    report({ kind: 'week', name: '' });
    return undefined;
  }
  let isWhole = true;
  const readable = <Line>(lines: unknown, parse: (line: Fields) => Line): Line[] =>
    (isList(lines) ? lines : []).flatMap((line) => {
      const parsed = attempt(() => parse(check(line, isRecord)));
      isWhole &&= parsed !== undefined;
      return parsed === undefined ? [] : [parsed];
    });
  const week: BackupWeek = {
    weekStart,
    dishes: readable(fields.dishes, parseDish),
    mealsOut: readable(fields.mealsOut, parseMealOut),
    extras: readable(fields.extras, parseExtra),
  };
  if (!isWhole) {
    report({ kind: 'week', name: weekStart });
  }
  return week;
}

/** Rows that the lists say they have, before looking at any of them. */
function rowsIn(values: readonly unknown[]): number {
  const lengthOf = (value: unknown) => (Array.isArray(value) ? value.length : 0);
  return values.reduce<number>(
    (sum, value) =>
      sum + 1 + (isRecord(value) ? Object.values(value).map(lengthOf) : []).reduce(add, 0),
    0,
  );
}

const add = (one: number, other: number) => one + other;

/** Reads the text of a backup. It may come from anywhere, so nothing in it is taken for granted. */
export function parseBackupJson(text: string): ParsedBackup {
  const content = attempt((): unknown => JSON.parse(text));
  if (!isRecord(content) || content.format !== FORMAT || !isNumber(content.version)) {
    return { ok: false, problem: 'notBackup' };
  }
  if (content.version > VERSION) {
    return { ok: false, problem: 'newerVersion' };
  }
  const { recipes, weeks = [] } = content;
  if (!isList(recipes)) {
    return { ok: false, problem: 'notBackup' };
  }
  const weekList = isList(weeks) ? weeks : [];
  if (rowsIn(recipes) + rowsIn(weekList) > BACKUP_LIMITS.rows) {
    return { ok: false, problem: 'tooBig' };
  }
  const problems: BackupProblem[] = [];
  const report = (problem: BackupProblem) => void problems.push(problem);
  const data = {
    createdAt: attempt(() => parseDate(content.createdAt)) ?? 0,
    recipes: parseRecipes(recipes, report),
    weeks: weekList.map((week) => parseWeek(week, report)).filter((week) => week !== undefined),
  };
  return { ok: true, data, problems };
}
