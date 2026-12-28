import { isRecord } from '@apps/shared';

import { es } from '@/i18n/es';
import type { DeletedRecipe } from '@/store/recently-deleted';
import type { LostRecipe } from '@/sync/lost-recipes';

/** More names than this would cover the screen of a phone. */
const MAX_NAMES = 3;

/** A title may be very long. */
const MAX_TITLE = 40;

/** More than these are only «más de 50», so that what the device keeps stays small. */
const MAX_COUNTED = 50;

const ZERO_WIDTH_JOINER = '\u200d';
/** Accents, variants, skin tones and flag tags: what changes the character before. */
const JOINS_BEFORE =
  /^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\u200d\ufe00-\ufe0f\ufe20-\ufe2f\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}]/u;
/** Two of them are one flag. */
const HALF_FLAG = /^[\u{1f1e6}-\u{1f1ff}]/u;

/** Whether a cut before `characters[at]` breaks an emoji or an accent. */
function breaksAt(characters: readonly string[], at: number): boolean {
  const next = characters[at] ?? '';
  let halves = 0;
  while (HALF_FLAG.test(characters[at - 1 - halves] ?? '')) {
    halves++;
  }
  return (
    JOINS_BEFORE.test(next) ||
    characters[at - 1] === ZERO_WIDTH_JOINER ||
    (HALF_FLAG.test(next) && halves % 2 === 1)
  );
}

/** By hand, as phones don't have `Intl.Segmenter`. */
function shorten(title: string): string {
  const characters = [...title];
  if (characters.length <= MAX_TITLE) {
    return title;
  }
  let end = MAX_TITLE;
  while (end > 1 && breaksAt(characters, end)) {
    end--;
  }
  return `${characters.slice(0, end).join('').trimEnd()}…`;
}

/** A recipe's title as the notices show it. */
export const quoteTitle = (title: string) =>
  title === '' ? es.sync.lost.untitled : es.sync.lost.quoted(shorten(title));

export const NONE_LOST: readonly LostRecipe[] = [];

/** One more than those counted says that there were more. The titles keep more than is shown. */
const toKeep = (recipes: readonly LostRecipe[]): readonly LostRecipe[] =>
  recipes.slice(0, MAX_COUNTED + 1).map(({ id, title }) => ({
    id,
    title: [...title].slice(0, 2 * MAX_TITLE).join(''),
  }));

/** What the device kept. */
export function parseLostRecipes(saved: unknown): readonly LostRecipe[] {
  return !Array.isArray(saved)
    ? NONE_LOST
    : toKeep(
        saved.flatMap((recipe: unknown) =>
          isRecord(recipe) && typeof recipe.id === 'string' && typeof recipe.title === 'string'
            ? [{ id: recipe.id, title: recipe.title }]
            : [],
        ),
      );
}

/** Adds the new ones, each recipe once: another tab or a second exchange may tell it again. */
export function addLostRecipes(
  before: readonly LostRecipe[],
  added: readonly LostRecipe[],
): readonly LostRecipe[] {
  return toKeep([...new Map([...before, ...added].map((recipe) => [recipe.id, recipe])).values()]);
}

/** As it is now: until it is deleted for good, it can be recovered. */
export type LostRecipeNow = LostRecipe & Readonly<{ isRecoverable?: boolean }>;

/** What became of the recipes in the notice. One that is back here has nothing to say. */
export function lostRecipesNow(
  recipes: readonly LostRecipe[],
  live: Readonly<Record<string, unknown>>,
  deleted: readonly DeletedRecipe[],
): readonly LostRecipeNow[] {
  const here = new Set(Object.keys(live));
  const recoverable = new Set(deleted.map(({ id }) => id));
  return recipes
    .filter(({ id }) => !here.has(id))
    .map(({ id, title }) => ({ id, title, isRecoverable: recoverable.has(id) }));
}

const quoted = (recipes: readonly LostRecipe[]) => recipes.map(({ title }) => quoteTitle(title));

function listNames(recipes: readonly LostRecipe[]): string {
  const texts = es.sync.lost;
  const shown = quoted(recipes.slice(0, MAX_NAMES));
  const rest = recipes.length - shown.length;
  const more = recipes.length > MAX_COUNTED ? texts.andOthers : texts.more(rest);
  return [...shown, ...(rest > 0 ? [more] : [])].join(', ');
}

/** The notice for recipes with changes, of anyone, that another device deleted. */
export function lostRecipesText(
  recipes: readonly LostRecipeNow[],
): Readonly<{ title: string; message: string }> | undefined {
  const { one, many } = es.sync.lost;
  const gone = recipes.filter(({ isRecoverable }) => isRecoverable !== true);
  const [first] = quoted(recipes);
  if (first === undefined) {
    return undefined;
  }
  if (recipes.length === 1) {
    return { title: one.title(first), message: gone.length === 0 ? one.recoverable : one.message };
  }
  const title =
    recipes.length > MAX_COUNTED ? many.titleOver(MAX_COUNTED) : many.title(recipes.length);
  if (gone.length === 0) {
    return { title, message: many.recoverable(listNames(recipes)) };
  }
  const message = gone.length === recipes.length ? many.message : many.someRecoverable;
  return { title, message: message(listNames(gone)) };
}
