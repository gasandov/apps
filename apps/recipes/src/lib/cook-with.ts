import { normalizeForSearch } from '@/lib/recipe-search';

/** The most ingredient suggestions shown while typing. */
export const MAX_SUGGESTIONS = 6;

/** Limits of POST /chef/cook (apps/recipes-api/src/chef/cook.ts); the API rejects more. */
export const MAX_COOK_RECIPES = 10;
export const MAX_COOK_INGREDIENTS = 30;

export type CookableRecipe = Readonly<{
  id: string;
  title: string;
  ingredientNames: readonly string[];
}>;

export type CookMatch = Readonly<{
  id: string;
  title: string;
  /** Ingredients of the recipe the user has (by recipe wording). */
  have: readonly string[];
  /** Ingredients of the recipe the user does not have. */
  missing: readonly string[];
}>;

/** Splits "huevo, jitomate" into clean, distinct ingredient names (case and accents ignored). */
export function parseIngredientInput(text: string, existing: readonly string[] = []): string[] {
  const seen = new Set(existing.map(normalizeForSearch));
  const result: string[] = [];
  for (const part of text.split(/[,;\n]/)) {
    const name = part.trim().replaceAll(/\s+/g, ' ');
    const key = normalizeForSearch(name);
    if (key !== '' && !seen.has(key)) {
      seen.add(key);
      result.push(name);
    }
  }
  return result;
}

/** True when every word of what the user has appears in the recipe's ingredient ("tomate" matches "jitomate"). */
function isCovered(ingredient: string, available: readonly string[]): boolean {
  const name = normalizeForSearch(ingredient);
  return available.some((item) => {
    const words = normalizeForSearch(item).split(/\s+/).filter(Boolean);
    return words.length > 0 && words.every((word) => name.includes(word));
  });
}

/**
 * Saved recipes that use at least one ingredient the user has, best first:
 * fewest missing ingredients, then most ingredients had, then title.
 */
export function rankRecipes(
  recipes: readonly CookableRecipe[],
  available: readonly string[],
  staples: readonly string[] = [],
): CookMatch[] {
  const matches: CookMatch[] = [];
  for (const recipe of recipes) {
    // Pantry staples (salt, water…) are always at home: they neither match nor count as missing.
    const names = recipe.ingredientNames.filter((name) => !isCovered(name, staples));
    const have = names.filter((name) => isCovered(name, available));
    if (have.length === 0) continue;
    const missing = names.filter((name) => !isCovered(name, available));
    matches.push({ id: recipe.id, title: recipe.title, have, missing });
  }
  const collator = new Intl.Collator('es', { sensitivity: 'base' });
  return matches.sort(
    (a, b) =>
      a.missing.length - b.missing.length ||
      b.have.length - a.have.length ||
      collator.compare(a.title, b.title),
  );
}

/** Ingredient names from the saved recipes that contain what is being typed, minus the ones already chosen. */
export function suggestIngredients(
  recipes: readonly CookableRecipe[],
  typed: string,
  chosen: readonly string[],
): string[] {
  const query = normalizeForSearch(typed);
  if (query === '') return [];
  const taken = new Set(chosen.map(normalizeForSearch));
  const found = new Map<string, string>();
  for (const recipe of recipes) {
    for (const name of recipe.ingredientNames) {
      const key = normalizeForSearch(name);
      if (key.includes(query) && !taken.has(key) && !found.has(key)) found.set(key, name);
    }
  }
  return [...found.values()].sort((a, b) => a.length - b.length).slice(0, MAX_SUGGESTIONS);
}

/** The «Siempre tengo» list as stored: one name per line. */
export function parseStaples(stored: string): string[] {
  return parseIngredientInput(stored.replaceAll(',', ' '), []);
}

export function serializeStaples(staples: readonly string[]): string {
  return staples.join('\n');
}
