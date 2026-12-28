import { maxDishDays, type Meal, mealOutKey, type MenuDish } from '@/lib/menu';
import { MAX_SERVINGS, MIN_SERVINGS } from '@/lib/servings';
import { DAYS_IN_WEEK, isWeekStart } from '@/lib/week';

import type { Table } from 'tinybase/with-schemas';

import type { AppSchemas, AppStore } from './create-store';
import { hasRecipe } from './recently-deleted';
import { defaultDeps, type Deps } from './recipes';

/** Where a dish sits in the week, and how it is served. */
export type DishPlacement = Readonly<{
  day: number;
  meal: Meal;
  course: string;
  /** Servings for each day the dish is eaten. */
  servings: number;
  /** Days in a row it is eaten, from `day`: cooked once, then leftovers. */
  days: number;
}>;

export type NewDish = DishPlacement & Readonly<{ weekStart: string; recipeId: string }>;

/**
 * A week's menu row id. One menu per week, with an id made from the week, so
 * two devices that start the same week offline end up with one menu after
 * they sync instead of two.
 */
export function menuIdForWeek(weekStart: string): string {
  return `week-${weekStart}`;
}

/** The row id of a «Comemos fuera» mark: one per meal of a day of a week. */
export function mealOutRowId(weekStart: string, day: number, meal: Meal): string {
  return `${menuIdForWeek(weekStart)}-${mealOutKey(day, meal)}`;
}

/** Throws if a dish can't be placed there. */
export function validatePlacement({ day, servings, course, days }: DishPlacement): void {
  if (!Number.isInteger(day) || day < 0 || day >= DAYS_IN_WEEK) {
    throw new Error('Dish day must be a whole number from 0 (Monday) to 6 (Sunday)');
  }
  if (!Number.isInteger(days) || days < 1 || days > maxDishDays(day)) {
    throw new Error('Dish days must be a whole number from 1 to the days left in the week');
  }
  if (!Number.isInteger(servings) || servings < MIN_SERVINGS || servings > MAX_SERVINGS) {
    throw new Error(`Dish servings must be a whole number from ${MIN_SERVINGS} to ${MAX_SERVINGS}`);
  }
  if (course.trim() === '') {
    throw new Error('Dish course must not be empty');
  }
}

/** Ensures the week's menu row exists. Call inside a transaction. */
function ensureMenu(store: AppStore, weekStart: string) {
  const menuId = menuIdForWeek(weekStart);
  if (!store.hasRow('menus', menuId)) {
    store.setRow('menus', menuId, { weekStart, generatedBy: 'user' });
  }
  return menuId;
}

/** Planning a dish on a meal means cooking there, so its «Comemos fuera» marks go. */
function clearMealsOut(store: AppStore, weekStart: string, placement: DishPlacement) {
  for (let day = placement.day; day < placement.day + placement.days; day++) {
    store.delRow('mealsOut', mealOutRowId(weekStart, day, placement.meal));
  }
}

/** Adds a recipe to a week's menu, creating the week's menu if needed. Returns the dish id. */
export function addDish(store: AppStore, dish: NewDish, deps: Deps = defaultDeps): string {
  if (!isWeekStart(dish.weekStart)) {
    throw new Error('Menu week must start on a Monday, as YYYY-MM-DD');
  }
  if (!hasRecipe(store, dish.recipeId)) {
    throw new Error('Only saved recipes can be added to a menu');
  }
  validatePlacement(dish);
  const id = deps.newId();
  store.transaction(() => {
    const menuId = ensureMenu(store, dish.weekStart);
    clearMealsOut(store, dish.weekStart, dish);
    store.setRow('menuItems', id, {
      menuId,
      day: dish.day,
      meal: dish.meal,
      course: dish.course,
      recipeId: dish.recipeId,
      servings: dish.servings,
      days: dish.days,
    });
  });
  return id;
}

/** Moves a dish or changes its course or servings. Returns false if it doesn't exist. */
export function updateDish(store: AppStore, id: string, placement: DishPlacement): boolean {
  if (!store.hasRow('menuItems', id)) {
    return false;
  }
  validatePlacement(placement);
  const weekStart = store.getCell(
    'menus',
    store.getCell('menuItems', id, 'menuId') ?? '',
    'weekStart',
  );
  store.transaction(() => {
    if (weekStart !== undefined) {
      clearMealsOut(store, weekStart, placement);
    }
    store.setPartialRow('menuItems', id, { ...placement });
  });
  return true;
}

/**
 * Marks a meal of a day as «Comemos fuera» (no cooking), or clears the mark.
 * The menu offers the mark only on a meal with no dishes, and planning a dish
 * there later clears it, so a marked meal never has dishes to cook or buy.
 */
export function setMealOut(
  store: AppStore,
  weekStart: string,
  day: number,
  meal: Meal,
  out: boolean,
): void {
  if (!isWeekStart(weekStart)) {
    throw new Error('Menu week must start on a Monday, as YYYY-MM-DD');
  }
  if (!Number.isInteger(day) || day < 0 || day >= DAYS_IN_WEEK) {
    throw new Error('Day must be a whole number from 0 (Monday) to 6 (Sunday)');
  }
  const rowId = mealOutRowId(weekStart, day, meal);
  if (!out) {
    store.delRow('mealsOut', rowId);
    return;
  }
  store.transaction(() => {
    const menuId = ensureMenu(store, weekStart);
    store.setRow('mealsOut', rowId, { menuId, day, meal });
  });
}

/** Takes a dish off the menu. Returns false if it doesn't exist. */
export function removeDish(store: AppStore, id: string): boolean {
  if (!store.hasRow('menuItems', id)) {
    return false;
  }
  store.delRow('menuItems', id);
  return true;
}

/** Removes every dish and «Comemos fuera» mark of a week. Returns how many dishes were removed. */
export function clearWeek(store: AppStore, weekStart: string): number {
  const menuId = menuIdForWeek(weekStart);
  let removed = 0;
  store.transaction(() => {
    for (const id of store.getRowIds('menuItems')) {
      if (store.getCell('menuItems', id, 'menuId') === menuId) {
        store.delRow('menuItems', id);
        removed++;
      }
    }
    for (const id of store.getRowIds('mealsOut')) {
      if (store.getCell('mealsOut', id, 'menuId') === menuId) {
        store.delRow('mealsOut', id);
      }
    }
  });
  return removed;
}

type AppTables = AppSchemas[0];

/** The tables a week's dishes are read from. `recipes` has only those not deleted (`liveRecipes`). */
export type MenuTables = Readonly<{
  menuItems: Table<AppTables, 'menuItems'>;
  recipes: Table<AppTables, 'recipes'>;
}>;

/** A dish with its recipe's title and photo, or undefined if the dish or its recipe is gone or deleted. */
export function dishFromTables(id: string, tables: MenuTables): MenuDish | undefined {
  const item = tables.menuItems[id];
  const recipe = item === undefined ? undefined : tables.recipes[item.recipeId];
  if (item === undefined || recipe === undefined) {
    return undefined;
  }
  return {
    id,
    day: item.day,
    meal: item.meal,
    course: item.course,
    servings: item.servings,
    days: item.days,
    recipeId: item.recipeId,
    title: recipe.title,
    photoUri: recipe.photoUri,
  };
}

/** The «Comemos fuera» marks of a week, as `mealOutKey` keys, for `planWeek`. */
export function weekMealsOutFromTables(
  weekStart: string,
  mealsOut: Table<AppTables, 'mealsOut'>,
): Set<string> {
  const menuId = menuIdForWeek(weekStart);
  return new Set(
    Object.values(mealsOut)
      .filter((mark) => mark.menuId === menuId)
      .map((mark) => mealOutKey(mark.day, mark.meal)),
  );
}

/** Every dish planned for the week that starts on `weekStart`. */
export function weekDishesFromTables(weekStart: string, tables: MenuTables): MenuDish[] {
  const menuId = menuIdForWeek(weekStart);
  return (
    Object.entries(tables.menuItems)
      // A day outside the week (e.g. from a bad sync) has nowhere to show, so it is left out.
      .filter(
        ([, item]) =>
          item.menuId === menuId &&
          Number.isInteger(item.day) &&
          item.day >= 0 &&
          item.day < DAYS_IN_WEEK,
      )
      .map(([id]) => dishFromTables(id, tables))
      .filter((dish) => dish !== undefined)
  );
}
