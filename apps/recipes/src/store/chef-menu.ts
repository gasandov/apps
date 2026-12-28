import { courseForRecipe } from '@/lib/menu';
import type { MenuItem, MenuRecipe } from '@/lib/chef/types';
import { MAX_SERVINGS, MIN_SERVINGS } from '@/lib/servings';

import type { AppStore } from './create-store';
import { addDish, menuIdForWeek } from './menus';
import { hasRecipe, liveRecipes } from './recently-deleted';
import { defaultDeps, type Deps } from './recipes';

export type ApplyMode = 'replace' | 'fill';

function clampServings(servings: number): number {
  return Math.min(MAX_SERVINGS, Math.max(MIN_SERVINGS, Math.round(servings)));
}

/** Every saved recipe with the fields CHEF plans from: cuisine, course and ingredient names in order. */
export function menuRecipesFromStore(store: AppStore): MenuRecipe[] {
  const names = new Map<string, { position: number; name: string }[]>();
  for (const line of Object.values(store.getTable('recipeIngredients'))) {
    const list = names.get(line.recipeId) ?? [];
    list.push({ position: line.position, name: line.ingredientName });
    names.set(line.recipeId, list);
  }
  return Object.entries(liveRecipes(store.getTable('recipes'))).map(([id, row]) => ({
    id,
    title: row.title,
    cuisine: row.cuisine,
    course: row.course,
    servings: row.baseServings,
    ingredients: (names.get(id) ?? [])
      .sort((a, b) => a.position - b.position)
      .map((line) => line.name),
  }));
}

/**
 * Puts CHEF's dishes on a week. `replace` first removes every dish of the
 * week; `fill` keeps them (the caller already dropped the items that land on
 * taken meals). Dishes whose recipe was deleted meanwhile are skipped.
 * Returns how many dishes were added.
 */
export function applyChefMenu(
  store: AppStore,
  weekStart: string,
  items: readonly MenuItem[],
  mode: ApplyMode,
  deps: Deps = defaultDeps,
  generatedBy: 'chef' | 'random' = 'chef',
): number {
  const menuId = menuIdForWeek(weekStart);
  let added = 0;
  store.transaction(() => {
    const hadDishes = Object.values(store.getTable('menuItems')).some(
      (row) => row.menuId === menuId,
    );
    if (mode === 'replace') {
      for (const [id, row] of Object.entries(store.getTable('menuItems'))) {
        if (row.menuId === menuId) store.delRow('menuItems', id);
      }
    }
    for (const item of items) {
      const course = store.getCell('recipes', item.recipeId, 'course');
      if (course === undefined || !hasRecipe(store, item.recipeId)) continue;
      addDish(
        store,
        {
          weekStart,
          recipeId: item.recipeId,
          day: item.day,
          meal: item.meal,
          course: courseForRecipe(course),
          servings: clampServings(item.servings),
          days: 1,
        },
        deps,
      );
      added++;
    }
    // A week planned from nothing, or replaced, belongs to the generator; a filled one stays the user's.
    if (added > 0 && (mode === 'replace' || !hadDishes)) {
      store.setCell('menus', menuId, 'generatedBy', generatedBy);
    }
  });
  return added;
}
