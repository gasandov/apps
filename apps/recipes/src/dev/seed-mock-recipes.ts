import type { AppStore } from '@/store/create-store';
import { addRecipe, toggleFavorite } from '@/store/recipes';
import { MOCK_ID_PREFIX } from '@/store/synced-data';

import { MOCK_SIZES, mockRecipes } from './mock-recipes';

/** Row ids are "mock-<recipe number>-<row>"; real ids are UUIDs, so they never match. */
const MOCK_ID = new RegExp(`^${MOCK_ID_PREFIX}(\\d+)-\\d+$`);

/** Every seventh mock recipe is a favorite. */
const FAVORITE_EVERY = 7;

/** The mock set size asked for in EXPO_PUBLIC_MOCK_RECIPES, or 0 (no mocks) for anything else. */
export function mockSizeFromText(text: string | undefined): number {
  return MOCK_SIZES.find((size) => String(size) === text) ?? 0;
}

/** The number of the mock recipe a row id belongs to, or 0 if it isn't a mock. */
function mockNumber(id: string): number {
  return Number(MOCK_ID.exec(id)?.[1] ?? 0);
}

/** The size of the set added earlier, even if some of its recipes were deleted since. */
function currentSize(store: AppStore): number {
  const highest = store.getRowIds('recipes').reduce((max, id) => Math.max(max, mockNumber(id)), 0);
  return highest === 0 ? 0 : (MOCK_SIZES.find((size) => size >= highest) ?? highest);
}

function addMock(store: AppStore, number: number, now: number) {
  const recipe = mockRecipes[number - 1];
  if (recipe === undefined) {
    return;
  }
  let rows = 0;
  const createdAt = now - number * 60_000;
  const deps = { newId: () => `${MOCK_ID_PREFIX}${number}-${rows++}`, now: () => createdAt };
  const id = addRecipe(store, recipe, deps);
  if (number % FAVORITE_EVERY === 1) {
    toggleFavorite(store, id, deps);
  }
}

/**
 * Deletes the mocks numbered above `size` and all that points to them. Goes
 * over each table once: `deleteRecipe` reads every row for each recipe, which
 * is too slow for a thousand.
 */
function removeMocksAbove(store: AppStore, size: number) {
  for (const tableId of [
    'recipeIngredients',
    'recipeSteps',
    'menuItems',
    'recipeMessages',
  ] as const) {
    for (const rowId of store.getRowIds(tableId)) {
      if (mockNumber(store.getCell(tableId, rowId, 'recipeId') ?? '') > size) {
        store.delRow(tableId, rowId);
      }
    }
  }
  for (const tableId of ['favorites', 'recipes'] as const) {
    for (const rowId of store.getRowIds(tableId)) {
      if (mockNumber(rowId) > size) {
        store.delRow(tableId, rowId);
      }
    }
  }
}

/**
 * Makes the store hold the mock set of `size` recipes (0 for none), adding or
 * removing only the difference. A mock that was edited or deleted while
 * testing stays that way. The user's own recipes are never touched.
 */
export function setMockRecipes(store: AppStore, size: number, now: number = Date.now()): void {
  const current = currentSize(store);
  store.transaction(() => {
    if (size < current) {
      removeMocksAbove(store, size);
    }
    for (let number = current + 1; number <= size; number++) {
      addMock(store, number, now);
    }
  });
}
