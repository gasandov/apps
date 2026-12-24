import { buildGroceryList, isStillTicked, type GroceryDish } from '@/lib/grocery-list';
import {
  STORE_SECTIONS,
  ingredientKey,
  isStoreSection,
  sectionForIngredient,
  type StoreSection,
} from '@/lib/store-sections';
import type { UnitCode } from '@apps/shared';

import type { Table } from 'tinybase/with-schemas';

import type { AppSchemas, AppStore } from './create-store';
import { homeDays } from '@/lib/menu';

import { menuIdForWeek, weekDishesFromTables, weekMealsOutFromTables } from './menus';
import { defaultDeps, type Deps, type IngredientLine } from './recipes';

type AppTables = AppSchemas[0];

/** The tables a week's grocery list is read from, as `useTable` returns them. */
export type GroceryTables = Readonly<{
  menuItems: Table<AppTables, 'menuItems'>;
  recipes: Table<AppTables, 'recipes'>;
  recipeIngredients: Table<AppTables, 'recipeIngredients'>;
  ingredients: Table<AppTables, 'ingredients'>;
  groceryItems: Table<AppTables, 'groceryItems'>;
  mealsOut: Table<AppTables, 'mealsOut'>;
}>;

/** One item of the grocery list as the screen shows it. */
export type GroceryListItem = Readonly<{
  /** The `groceryItems` row id that holds its tick (and, for extras, the item itself). */
  id: string;
  name: string;
  quantity: number | null;
  unit: UnitCode | null;
  section: StoreSection;
  checked: boolean;
  /** True for items the user added by hand. */
  extra: boolean;
  /** Ticked and put away with "Limpiar marcados": the screen hides it unless asked to show it. */
  cleared: boolean;
}>;

/**
 * The row id that holds the tick of a list line built from the menu: the
 * week's menu id plus the line's key (ingredient and kind of unit). Made
 * from data rather than random, so it stays the same when the menu changes
 * and two devices ticking the same line offline merge into one row on sync.
 */
export function groceryItemId(weekStart: string, entryKey: string): string {
  return `${menuIdForWeek(weekStart)}/${entryKey}`;
}

type TickRow = GroceryTables['groceryItems'][string];

/**
 * Where an earlier version saved the tick of a line of pieces: amounts with no
 * unit had their own `count` key before they counted as pieces.
 */
function legacyTickId(id: string): string | undefined {
  return id.endsWith('|piece') ? id.replace(/\|piece$/, '|count') : undefined;
}

/** The tick of a menu line, adding in one saved under its old `count` key. */
function tickOf(rows: GroceryTables['groceryItems'], id: string): TickRow | undefined {
  const tick: TickRow | undefined = rows[id];
  const legacyId = legacyTickId(id);
  const legacy: TickRow | undefined = legacyId === undefined ? undefined : rows[legacyId];
  if (tick === undefined || legacy === undefined) {
    return tick ?? legacy;
  }
  if (!tick.checked || !legacy.checked) {
    return tick;
  }
  return {
    ...tick,
    totalQuantity: (tick.totalQuantity ?? 0) + (legacy.totalQuantity ?? 0),
    cleared: tick.cleared === true && legacy.cleared === true,
  };
}

/** Sections the user picked for ingredients, keyed by `ingredientKey`. */
function chosenSections(ingredients: GroceryTables['ingredients']): Map<string, StoreSection> {
  const chosen = new Map<string, StoreSection>();
  for (const { name, storeSection } of Object.values(ingredients)) {
    if (isStoreSection(storeSection)) {
      chosen.set(ingredientKey(name), storeSection);
    }
  }
  return chosen;
}

/** Every dish of the week with its recipe's base servings and ingredient lines. */
function groceryDishes(weekStart: string, tables: GroceryTables): GroceryDish[] {
  const linesByRecipe = new Map<string, (IngredientLine & { position: number })[]>();
  for (const {
    recipeId,
    position,
    quantity,
    unit,
    ingredientName,
    note,
    scalable,
  } of Object.values(tables.recipeIngredients)) {
    const lines = linesByRecipe.get(recipeId) ?? [];
    lines.push({ position, quantity, unit, ingredientName, note, scalable });
    linesByRecipe.set(recipeId, lines);
  }
  const mealsOut = weekMealsOutFromTables(weekStart, tables.mealsOut);
  return weekDishesFromTables(weekStart, tables).map((dish) => ({
    // Cooked once for every day it is eaten at home; a day marked «Comemos fuera»
    // doesn't count, even if a dish and a mark met through sync.
    servings: dish.servings * homeDays(dish, mealsOut),
    baseServings: tables.recipes[dish.recipeId]?.baseServings ?? dish.servings,
    lines: (linesByRecipe.get(dish.recipeId) ?? []).sort((a, b) => a.position - b.position),
  }));
}

/**
 * The grocery list of the week that starts on `weekStart`: every ingredient
 * of the week's dishes, scaled and added up (see `buildGroceryList`), plus the
 * items added by hand. It is built from the menu each time it is read, so it
 * always matches the menu; ticks and extras live in `groceryItems` and are
 * kept when the menu changes. A ticked line comes back unticked when the menu
 * now needs more of it. Everything is on the device, so it works offline.
 */
export function groceryListFromTables(weekStart: string, tables: GroceryTables): GroceryListItem[] {
  const sections = chosenSections(tables.ingredients);
  const fromMenu = buildGroceryList(groceryDishes(weekStart, tables), sections).map((entry) => {
    const id = groceryItemId(weekStart, entry.key);
    const tick = tickOf(tables.groceryItems, id);
    const checked = isStillTicked(entry, tick);
    return {
      id,
      name: entry.name,
      quantity: entry.quantity,
      unit: entry.unit,
      section: entry.section,
      checked,
      extra: false,
      cleared: checked && tick?.cleared === true,
    };
  });
  const menuId = menuIdForWeek(weekStart);
  const extras = Object.entries(tables.groceryItems)
    .filter(([, row]) => row.menuId === menuId && row.extra)
    .map(([id, row]) => ({
      id,
      name: row.ingredientName,
      quantity: row.totalQuantity,
      unit: row.unit,
      section: sectionForIngredient(row.ingredientName, sections),
      checked: row.checked,
      extra: true,
      cleared: false,
    }));
  // Extras go after the menu's lines of their section, by name.
  return [...fromMenu, ...extras].sort(
    (a, b) =>
      STORE_SECTIONS.indexOf(a.section) - STORE_SECTIONS.indexOf(b.section) ||
      Number(a.extra) - Number(b.extra) ||
      (a.extra && b.extra ? a.name.localeCompare(b.name, 'es') || a.id.localeCompare(b.id) : 0),
  );
}

/**
 * Ticks or unticks an item. For a line built from the menu it also saves the
 * total at that moment, so the tick can be dropped when the menu needs more.
 */
export function setItemChecked(
  store: AppStore,
  weekStart: string,
  item: GroceryListItem,
  checked: boolean,
): void {
  if (item.extra) {
    if (store.hasRow('groceryItems', item.id)) {
      store.setCell('groceryItems', item.id, 'checked', checked);
    }
    return;
  }
  // The new row replaces a tick saved under the old key.
  const legacyId = legacyTickId(item.id);
  if (legacyId !== undefined) {
    store.delRow('groceryItems', legacyId);
  }
  store.setRow('groceryItems', item.id, {
    menuId: menuIdForWeek(weekStart),
    ingredientName: item.name,
    totalQuantity: item.quantity,
    unit: item.unit,
    checked,
    extra: false,
    cleared: false,
  });
}

export type ExtraItemInput = Readonly<{
  name: string;
  quantity?: number | null;
  unit?: UnitCode | null;
}>;

/** Adds an item by hand ("servilletas") to a week's list. Returns its id. */
export function addExtraItem(
  store: AppStore,
  weekStart: string,
  input: ExtraItemInput,
  deps: Deps = defaultDeps,
): string {
  const name = input.name.trim();
  if (name === '') {
    throw new Error('Grocery item name must not be empty');
  }
  const quantity = input.quantity ?? null;
  if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0)) {
    throw new Error('Grocery item quantity must be empty or a positive number');
  }
  const id = deps.newId();
  store.setRow('groceryItems', id, {
    menuId: menuIdForWeek(weekStart),
    ingredientName: name,
    totalQuantity: quantity,
    unit: quantity === null ? null : (input.unit ?? null),
    checked: false,
    extra: true,
    cleared: false,
  });
  return id;
}

/** Removes an item added by hand. Lines built from the menu can't be removed. Returns false if none. */
export function removeExtraItem(store: AppStore, id: string): boolean {
  if (!store.hasRow('groceryItems', id) || !store.getCell('groceryItems', id, 'extra')) {
    return false;
  }
  store.delRow('groceryItems', id);
  return true;
}

/** The tables of the store that a grocery list is read from. */
function tablesOf(store: AppStore): GroceryTables {
  return {
    menuItems: store.getTable('menuItems'),
    recipes: store.getTable('recipes'),
    recipeIngredients: store.getTable('recipeIngredients'),
    ingredients: store.getTable('ingredients'),
    groceryItems: store.getTable('groceryItems'),
    mealsOut: store.getTable('mealsOut'),
  };
}

/**
 * "Limpiar marcados" for a week: ticked items added by hand are deleted;
 * ticked lines from the menu are put away (`cleared`), so they leave the list
 * but stay bought, and come back unticked only if the menu needs more. The
 * week's unticked rows are deleted too; ticks of lines the menu no longer has
 * are kept, so a dish removed and added back keeps them. Returns how many
 * items were cleared.
 */
export function clearTicked(store: AppStore, weekStart: string): number {
  const items = groceryListFromTables(weekStart, tablesOf(store));
  const ticked = items.filter((item) => item.checked && !item.cleared);
  const menuId = menuIdForWeek(weekStart);
  store.transaction(() => {
    for (const item of ticked) {
      if (item.extra) {
        store.delRow('groceryItems', item.id);
      } else {
        // Saved whole first: the tick may still be only under its old key.
        setItemChecked(store, weekStart, item, true);
        store.setCell('groceryItems', item.id, 'cleared', true);
      }
    }
    for (const [id, row] of Object.entries(store.getTable('groceryItems'))) {
      if (row.menuId === menuId && !row.extra && !row.checked) {
        store.delRow('groceryItems', id);
      }
    }
  });
  return ticked.length;
}
