import type { Table } from 'tinybase/with-schemas';

import type { AppSchemas, AppStore } from './create-store';

/**
 * «Eliminadas recientemente» (decision 0031). A deleted recipe is only marked with
 * the date, in its `deletedAt` cell, and all its rows stay as they are.
 *
 * The date is a cell of the recipe, so that a merge does the right thing by itself:
 * no edit writes it, so an edit made elsewhere is kept and the recipe stays deleted;
 * of a deletion and a recovery, the latest wins; and it goes with the recipe when it
 * is deleted for good. An app from before this doesn't know the cell, and goes on
 * showing the recipe.
 */

type RecipesTable = Table<AppSchemas[0], 'recipes'>;
type Marked = Pick<RecipesTable[string], 'deletedAt'>;

const isMarked = ({ deletedAt }: Marked) => Boolean(deletedAt);

/**
 * The recipes that the person has, without those recently deleted. Every screen, count
 * and list starts here, or in the `useRecipes` hook. The same table if none is deleted.
 */
export function liveRecipes(recipes: RecipesTable): RecipesTable {
  const rows = Object.entries(recipes);
  const live = rows.filter(([, row]) => !isMarked(row));
  return live.length === rows.length ? recipes : Object.fromEntries(live);
}

/** Whether the person has this recipe: it exists and isn't deleted. */
export function hasRecipe(store: AppStore, id: string): boolean {
  return store.hasRow('recipes', id) && !isRecentlyDeleted(store, id);
}

export function isRecentlyDeleted(store: AppStore, id: string): boolean {
  return isMarked({ deletedAt: store.getCell('recipes', id, 'deletedAt') ?? null });
}

export type DeletedRecipe = Readonly<{
  id: string;
  title: string;
  photoUri: string;
  deletedAt: number;
}>;

/** Those of «Eliminadas recientemente», the last one deleted first. */
export function deletedRecipesFromTable(recipes: RecipesTable): DeletedRecipe[] {
  return Object.entries(recipes)
    .flatMap(([id, { title, photoUri, deletedAt }]) =>
      deletedAt ? [{ id, title, photoUri, deletedAt }] : [],
    )
    .sort((a, b) => b.deletedAt - a.deletedAt || (a.id < b.id ? -1 : 1));
}

/** Deletes a recipe in a way that can be undone. Returns false if the person doesn't have it. */
export function moveToRecentlyDeleted(
  store: AppStore,
  id: string,
  now: () => number = Date.now,
): boolean {
  if (!hasRecipe(store, id)) {
    return false;
  }
  store.setCell('recipes', id, 'deletedAt', now());
  return true;
}

/** Brings a recipe back as it was, also to the menus. Returns false if it isn't recently deleted. */
export function recoverRecipe(store: AppStore, id: string): boolean {
  if (!isRecentlyDeleted(store, id)) {
    return false;
  }
  // Never deletes the cell: a deleted cell is how a merge knows that a row is gone.
  store.setCell('recipes', id, 'deletedAt', null);
  return true;
}
