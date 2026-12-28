import { isRecord } from '@apps/shared';

import { es } from '@/i18n/es';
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

/** The notice for recipes with changes, of anyone, that another device deleted. */
export function lostRecipesText(
  recipes: readonly LostRecipe[],
): Readonly<{ title: string; message: string }> | undefined {
  const texts = es.sync.lost;
  const names = recipes.map(({ title }) => quoteTitle(title));
  const [first] = names;
  if (first === undefined) {
    return undefined;
  }
  if (names.length === 1) {
    return { title: texts.one.title(first), message: texts.one.message };
  }
  const shown = names.slice(0, MAX_NAMES);
  if (names.length > MAX_COUNTED) {
    return {
      title: texts.many.titleOver(MAX_COUNTED),
      message: texts.many.message([...shown, texts.andOthers].join(', ')),
    };
  }
  const rest = names.length - shown.length;
  const list = [...shown, ...(rest > 0 ? [texts.more(rest)] : [])].join(', ');
  return { title: texts.many.title(names.length), message: texts.many.message(list) };
}
