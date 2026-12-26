import { es } from '@/i18n/es';
import type { LostRecipe } from '@/sync/lost-recipes';

/** More names than this would cover the screen of a phone. */
const MAX_NAMES = 3;

/** Adds the new ones, each recipe once: another tab or a second exchange may tell it again. */
export function addLostRecipes(
  before: readonly LostRecipe[],
  added: readonly LostRecipe[],
): readonly LostRecipe[] {
  return [...new Map([...before, ...added].map((recipe) => [recipe.id, recipe])).values()];
}

/** The notice for recipes with recent changes, of anyone, that another device deleted. */
export function lostRecipesText(
  recipes: readonly LostRecipe[],
): Readonly<{ title: string; message: string }> | undefined {
  const texts = es.sync.lost;
  const names = recipes.map(({ title }) => (title === '' ? texts.untitled : texts.quoted(title)));
  const [first] = names;
  if (first === undefined) {
    return undefined;
  }
  if (names.length === 1) {
    return { title: texts.one.title(first), message: texts.one.message };
  }
  const shown = names.slice(0, MAX_NAMES);
  const rest = names.length - shown.length;
  const list = [...shown, ...(rest > 0 ? [texts.more(rest)] : [])].join(', ');
  return { title: texts.many.title(names.length), message: texts.many.message(list) };
}
