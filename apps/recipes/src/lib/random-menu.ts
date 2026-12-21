import { DAYS_IN_WEEK } from '@/lib/week';

import type { MenuItem, MenuRecipe } from './chef/types';
import { courseForRecipe, type Meal } from './menu';

export type RandomMenuChoices = Readonly<{
  meals: readonly Meal[];
  servings: number;
}>;

/** A number in [0, 1), like `Math.random`; injected so tests are deterministic. */
export type RandomSource = () => number;

/** Recipes that can be a meal's main dish: desserts, drinks, sides, soups and starters never are. */
export function mainDishes<T extends Pick<MenuRecipe, 'course'>>(recipes: readonly T[]): T[] {
  return recipes.filter((recipe) => courseForRecipe(recipe.course) === 'main');
}

function shuffled<T>(list: readonly T[], random: RandomSource): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * One main dish for every chosen meal of the week, no AI involved. Dishes are
 * dealt from a shuffled deck, so nothing repeats until every main has been
 * used; then the deck is reshuffled and never starts with the dish just served.
 * Returns nothing when no recipe is a main dish.
 */
export function planRandomMenu(
  recipes: readonly MenuRecipe[],
  { meals, servings }: RandomMenuChoices,
  random: RandomSource = Math.random,
): MenuItem[] {
  const mains = mainDishes(recipes);
  if (mains.length === 0) return [];
  const items: MenuItem[] = [];
  let deck: MenuRecipe[] = [];
  let last = '';
  for (let day = 0; day < DAYS_IN_WEEK; day++) {
    for (const meal of meals) {
      if (deck.length === 0) {
        deck = shuffled(mains, random);
        if (deck.length > 1 && deck[0].id === last) deck.push(...deck.splice(0, 1));
      }
      const [recipe] = deck.splice(0, 1);
      last = recipe.id;
      items.push({ day, meal, recipeId: recipe.id, servings });
    }
  }
  return items;
}
