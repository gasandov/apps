import { photoIdOf } from '@/lib/photo-files';
import { totalMinutes, type FilterableRecipe } from '@/lib/recipe-filters';
import { type SourceType, type UnitCode } from '@apps/shared';
import { newId } from '@/lib/uuid';

import type { Table } from 'tinybase/with-schemas';

import type { AppSchemas, AppStore } from './create-store';
import { hasRecipe, liveRecipes } from './recently-deleted';
import { dateOfPick } from './recipe-photos';

export type { SourceType };

export type IngredientLine = {
  /** Null for lines with no amount, such as "sal al gusto". */
  quantity: number | null;
  /** Null for lines counted without a unit ("2 huevos") or with no amount. */
  unit: UnitCode | null;
  ingredientName: string;
  note: string;
  /** False for lines that must not change with servings ("al gusto"). */
  scalable: boolean;
};

export type RecipeInput = {
  title: string;
  description?: string;
  notes?: string;
  cuisine?: string;
  course?: string;
  baseServings: number;
  prepMinutes?: number | null;
  cookMinutes?: number | null;
  photoUri?: string;
  sourceUrl?: string;
  sourceType?: SourceType;
  ingredients: IngredientLine[];
  steps: string[];
};

export type Recipe = Required<RecipeInput> & {
  id: string;
  createdAt: number;
  updatedAt: number;
};

/** Injected so tests can control ids and time. */
export type Deps = {
  newId: () => string;
  now: () => number;
};

export const defaultDeps: Deps = { newId, now: Date.now };

function isOptionalMinutes(value: number | null | undefined): boolean {
  return value === undefined || value === null || (Number.isFinite(value) && value >= 0);
}

/** Throws if the app could not have saved this recipe. */
export function validateRecipe(input: RecipeInput): void {
  if (input.title.trim() === '') {
    throw new Error('Recipe title must not be empty');
  }
  if (!Number.isFinite(input.baseServings) || input.baseServings <= 0) {
    throw new Error('Recipe base servings must be a positive number');
  }
  if (!isOptionalMinutes(input.prepMinutes) || !isOptionalMinutes(input.cookMinutes)) {
    throw new Error('Recipe times must be empty or zero or more minutes');
  }
  for (const line of input.ingredients) {
    if (line.ingredientName.trim() === '') {
      throw new Error('Ingredient name must not be empty');
    }
    if (line.quantity === null) {
      if (line.scalable) {
        throw new Error('An ingredient without a quantity cannot scale');
      }
    } else if (!Number.isFinite(line.quantity) || line.quantity < 0) {
      throw new Error('Ingredient quantity must be zero or more');
    }
  }
}

/** `photoPickedAt` is that of `input.photoUri`. */
function recipeCells(input: RecipeInput, photoPickedAt: number) {
  return {
    title: input.title.trim(),
    description: input.description ?? '',
    notes: input.notes ?? '',
    cuisine: input.cuisine ?? '',
    course: input.course ?? '',
    baseServings: input.baseServings,
    prepMinutes: input.prepMinutes ?? null,
    cookMinutes: input.cookMinutes ?? null,
    photoUri: input.photoUri ?? '',
    photoPickedAt: input.photoUri ? photoPickedAt : 0,
    sourceUrl: input.sourceUrl ?? '',
    sourceType: input.sourceType ?? 'manual',
  };
}

function childRowIds(
  store: AppStore,
  tableId: 'recipeIngredients' | 'recipeSteps' | 'recipePhotos' | 'menuItems' | 'recipeMessages',
  recipeId: string,
): string[] {
  return store
    .getRowIds(tableId)
    .filter((rowId) => store.getCell(tableId, rowId, 'recipeId') === recipeId);
}

/** Child row ids of a recipe, ordered by position. */
function orderedChildRowIds(
  store: AppStore,
  tableId: 'recipeIngredients' | 'recipeSteps',
  recipeId: string,
): string[] {
  return childRowIds(store, tableId, recipeId).sort(
    (a, b) => store.getCell(tableId, a, 'position') - store.getCell(tableId, b, 'position'),
  );
}

/**
 * Writes the recipe's ingredient lines and steps. Existing rows are reused by
 * position, so an edit updates rows in place instead of replacing them with
 * new ids; that keeps lines from being duplicated when two devices' edits are
 * merged during sync. Rows left over from a longer old list are deleted.
 */
function writeChildren(store: AppStore, recipeId: string, input: RecipeInput, deps: Deps) {
  const ingredientRowIds = orderedChildRowIds(store, 'recipeIngredients', recipeId);
  input.ingredients.forEach((line, position) => {
    store.setRow('recipeIngredients', ingredientRowIds[position] ?? deps.newId(), {
      recipeId,
      position,
      quantity: line.quantity,
      unit: line.unit,
      ingredientName: line.ingredientName.trim(),
      note: line.note,
      scalable: line.scalable,
    });
  });
  for (const rowId of ingredientRowIds.slice(input.ingredients.length)) {
    store.delRow('recipeIngredients', rowId);
  }

  const stepRowIds = orderedChildRowIds(store, 'recipeSteps', recipeId);
  input.steps.forEach((text, position) => {
    store.setRow('recipeSteps', stepRowIds[position] ?? deps.newId(), { recipeId, position, text });
  });
  for (const rowId of stepRowIds.slice(input.steps.length)) {
    store.delRow('recipeSteps', rowId);
  }
}

function deleteChildren(store: AppStore, recipeId: string) {
  for (const rowId of childRowIds(store, 'recipeIngredients', recipeId)) {
    store.delRow('recipeIngredients', rowId);
  }
  for (const rowId of childRowIds(store, 'recipeSteps', recipeId)) {
    store.delRow('recipeSteps', rowId);
  }
}

/**
 * Adds a recipe with its ingredients and steps. Returns the new recipe id. With an `id` of the
 * caller, trying again after an error doesn't add the recipe twice.
 */
export function addRecipe(
  store: AppStore,
  input: RecipeInput,
  deps: Deps = defaultDeps,
  id = deps.newId(),
): string {
  validateRecipe(input);
  const now = deps.now();
  store.transaction(() => {
    // Every cell is written: a default has no time, so after a deletion it would not count.
    const dates = { createdAt: now, updatedAt: now, deletedAt: null };
    store.setRow('recipes', id, { ...recipeCells(input, dateOfPick(store, id, now)), ...dates });
    writeChildren(store, id, input, deps);
  });
  return id;
}

type AppTables = AppSchemas[0];

/** The tables a recipe is read from. `recipes` has only those not deleted (`liveRecipes`). */
export type RecipeTables = Readonly<{
  recipes: Table<AppTables, 'recipes'>;
  recipeIngredients: Table<AppTables, 'recipeIngredients'>;
  recipeSteps: Table<AppTables, 'recipeSteps'>;
}>;

/** Builds a recipe with its ingredients and steps in order, or undefined if it doesn't exist. */
export function recipeFromTables(id: string, tables: RecipeTables): Recipe | undefined {
  const row = tables.recipes[id];
  if (row === undefined) {
    return undefined;
  }
  const ingredients = Object.values(tables.recipeIngredients)
    .filter((line) => line.recipeId === id)
    .sort((a, b) => a.position - b.position)
    .map(({ quantity, unit, ingredientName, note, scalable }) => ({
      quantity,
      unit,
      ingredientName,
      note,
      scalable,
    }));
  const steps = Object.values(tables.recipeSteps)
    .filter((step) => step.recipeId === id)
    .sort((a, b) => a.position - b.position)
    .map((step) => step.text);
  const { deletedAt: _deletedAt, photoPickedAt: _pickedAt, ...saved } = row;
  return { id, ...saved, ingredients, steps };
}

/** The tables the Recetas list is filtered from. `recipes` as in `RecipeTables`. */
export type RecipeListTables = Readonly<{
  recipes: Table<AppTables, 'recipes'>;
  recipeIngredients: Table<AppTables, 'recipeIngredients'>;
  favorites: Table<AppTables, 'favorites'>;
}>;

/** Every recipe with the fields the list's search and filters need. */
export function filterableRecipesFromTables(tables: RecipeListTables): FilterableRecipe[] {
  const ingredientNames = new Map<string, string[]>();
  for (const line of Object.values(tables.recipeIngredients)) {
    const names = ingredientNames.get(line.recipeId) ?? [];
    names.push(line.ingredientName);
    ingredientNames.set(line.recipeId, names);
  }
  return Object.entries(tables.recipes).map(([id, row]) => ({
    id,
    title: row.title,
    cuisine: row.cuisine,
    course: row.course,
    totalMinutes: totalMinutes(row.prepMinutes, row.cookMinutes),
    ingredientNames: ingredientNames.get(id) ?? [],
    favorite: id in tables.favorites,
  }));
}

/** Reads a recipe with its ingredients and steps in order, or undefined if it is deleted. */
export function getRecipe(store: AppStore, id: string): Recipe | undefined {
  return recipeFromTables(id, {
    recipes: liveRecipes(store.getTable('recipes')),
    recipeIngredients: store.getTable('recipeIngredients'),
    recipeSteps: store.getTable('recipeSteps'),
  });
}

/** Lists the id of every recipe that isn't deleted, newest first. */
export function listRecipeIds(store: AppStore): string[] {
  return store.getSortedRowIds('recipes', 'createdAt', true).filter((id) => hasRecipe(store, id));
}

/**
 * Replaces a recipe's fields, ingredients and steps. Returns false if it doesn't exist.
 * One recently deleted keeps the edit and stays deleted, as when both met in a merge.
 */
export function updateRecipe(
  store: AppStore,
  id: string,
  input: RecipeInput,
  deps: Deps = defaultDeps,
): boolean {
  if (!store.hasRow('recipes', id)) {
    return false;
  }
  validateRecipe(input);
  // Always later than the version it replaces, also after a wrong clock was corrected:
  // restoring a backup compares these dates to find the most recent edit.
  const lastUpdate = store.getCell('recipes', id, 'updatedAt') ?? 0;
  const now = deps.now();
  const updatedAt = Math.max(now, lastUpdate + 1);
  const { photoUri, photoPickedAt } = store.getRow('recipes', id);
  const pickedAt = photoUri === input.photoUri ? (photoPickedAt ?? 0) : dateOfPick(store, id, now);
  store.transaction(() => {
    store.setPartialRow('recipes', id, { ...recipeCells(input, pickedAt), updatedAt });
    writeChildren(store, id, input, deps);
  });
  return true;
}

/**
 * Deletes a recipe for good at once, and everything that points to it: ingredients,
 * steps, its favorite mark and its dishes in weekly menus. Returns false if it
 * doesn't exist. What the person deletes goes to `moveToRecentlyDeleted` instead.
 */
export function deleteRecipe(store: AppStore, id: string): boolean {
  if (!store.hasRow('recipes', id)) {
    return false;
  }
  store.transaction(() => {
    deleteChildren(store, id);
    for (const rowId of childRowIds(store, 'menuItems', id)) {
      store.delRow('menuItems', rowId);
    }
    for (const rowId of childRowIds(store, 'recipeMessages', id)) {
      store.delRow('recipeMessages', rowId);
    }
    for (const rowId of childRowIds(store, 'recipePhotos', id)) {
      store.delRow('recipePhotos', rowId);
    }
    store.delRow('favorites', id);
    store.delRow('recipes', id);
  });
  return true;
}

/**
 * Whether any recipe has this photo, also one recently deleted: it may be recovered. Or if it was
 * replaced and has yet to go up, as this is the only copy.
 */
export function isPhotoUsed(store: AppStore, photoUri: string): boolean {
  return (
    store
      .getRowIds('recipes')
      .some((id) => store.getCell('recipes', id, 'photoUri') === photoUri) ||
    store.hasRow('photosWaiting', photoIdOf(photoUri) ?? '')
  );
}

export function isFavorite(store: AppStore, recipeId: string): boolean {
  return store.hasRow('favorites', recipeId);
}

/** Marks or unmarks a recipe as favorite. Returns the new state. */
export function toggleFavorite(
  store: AppStore,
  recipeId: string,
  deps: Deps = defaultDeps,
): boolean {
  if (isFavorite(store, recipeId)) {
    store.delRow('favorites', recipeId);
    return false;
  }
  if (!hasRecipe(store, recipeId)) {
    return false;
  }
  store.setRow('favorites', recipeId, { createdAt: deps.now() });
  return true;
}
