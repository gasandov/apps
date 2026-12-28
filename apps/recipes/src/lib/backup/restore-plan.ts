import type { AppSchemas, AppStore } from '@/store/create-store';
import { menuIdForWeek } from '@/store/menus';
import { SAMPLE_ID_PREFIX } from '@/store/sample-recipes';

import type { BackupData, BackupRecipe, BackupWeek } from './backup-json';

/**
 * - `new`: this device never had it.
 * - `update`: it is here, and the file has a later edit.
 * - `same`: it is here, with the same date and all its lines and steps.
 * - `repaired`: as `same`, but some lines or steps are missing here, as when two
 *   devices edited it at the same time. They are added, and nothing else changes.
 * - `newerHere`: it is here with a later edit, so it stays as it is.
 * - `comesBack`: it was deleted here, or on a device that syncs with this one.
 * - `deletedSample`: a sample recipe that nobody edited and was deleted here. It stays deleted.
 */
export type RestoreAction =
  'new' | 'update' | 'same' | 'repaired' | 'newerHere' | 'comesBack' | 'deletedSample';

export type PlannedRecipe = Readonly<{
  recipe: BackupRecipe;
  action: RestoreAction;
  /** The recipe of this device that it is or will be. Not always the id in the file. */
  id: string;
  /**
   * Whether its photo is taken from the file: always if it has none here, as after
   * syncing, which doesn't bring photos, and never if it has one. Nothing tells which
   * of two photos is newer, and the one here may be the only copy.
   */
  takesPhoto: boolean;
}>;

/** What restoring a backup would do. Nothing in it deletes anything. */
export type RestorePlan = Readonly<{
  recipes: readonly PlannedRecipe[];
  /** The weeks to restore: those with nothing planned here. */
  weeks: readonly BackupWeek[];
}>;

type StoredTable = keyof AppSchemas[0];

/** Says if the store ever had a row, also if it was deleted since. */
export function createRowHistory(store: AppStore) {
  // No hash is -1, so this gets every row, deleted ones included.
  const rows = store.getMergeableRowHashes(
    Object.fromEntries(Object.keys(store.getMergeableTableHashes()).map((id) => [id, -1])),
  );
  const known = new Map(
    Object.entries(rows).map(([tableId, hashes]) => [tableId, new Set(Object.keys(hashes))]),
  );
  return {
    wasEverHere: (tableId: StoredTable, rowId: string) => known.get(tableId)?.has(rowId) ?? false,
  };
}

export type RowHistory = ReturnType<typeof createRowHistory>;

const RESTORED_ID = /^restored-(\d+)-(.+)$/;

/**
 * How many times a row came back after it was deleted, and its first id.
 *
 * A deleted row can't come back with its id. Devices that sync keep its deletion, and
 * may apply it again to what they still get from others, cell by cell. A new id has no
 * past. It is made from the old one and not at random, so that restoring again, here
 * or on another device, finds the same recipe instead of adding one more.
 */
function parseId(id: string): Readonly<{ times: number; original: string; isRestored: boolean }> {
  const [, times = '0', original = id] = RESTORED_ID.exec(id) ?? [];
  return { times: Number(times), original, isRestored: original !== id };
}

const restoredId = (times: number, original: string) => `restored-${times}-${original}`;

/** The first id for this recipe, after its own, that this device never had. */
function nextId(id: string, wasEverHere: (id: string) => boolean): string {
  const { times, original } = parseId(id);
  let next = times + 1;
  while (wasEverHere(restoredId(next, original))) {
    next++;
  }
  return restoredId(next, original);
}

/**
 * The id for something of a recipe (a line, a step, a dish) that is restored in the
 * recipe `to`, when the file has it in `from`. If they aren't the same recipe, it can't
 * keep its id: another device may have it in the deleted one, and would delete it here.
 */
export function idInRecipe(
  id: string,
  { from, to }: Readonly<{ from: string; to: string }>,
  wasEverHere: (id: string) => boolean,
): string {
  if (from === to) {
    return id;
  }
  const { original, isRestored } = parseId(id);
  const { times } = parseId(to);
  const inRecipe = restoredId(times, original);
  // The first recipe has the first ids, except for what was added to one that came back.
  return times === 0 && isRestored && !wasEverHere(inRecipe) ? original : inRecipe;
}

export type LineTable = 'recipeIngredients' | 'recipeSteps';

export type FoundLine = Readonly<{ rowId: string; isHere: boolean }>;

/**
 * Finds the row of this device for each line or step of a planned recipe, or an id for
 * a new one. An id that was deleted, or belongs to another recipe, is never used.
 */
export function createLineFinder(store: AppStore, history: RowHistory, tableId: LineTable) {
  const wasEverHere = (rowId: string) => history.wasEverHere(tableId, rowId);
  const used = new Set<string>();
  return (id: string, recipe: Readonly<{ from: string; to: string }>): FoundLine => {
    const first = idInRecipe(id, recipe, wasEverHere);
    const isInRecipe = (rowId: string) => store.getCell(tableId, rowId, 'recipeId') === recipe.to;
    let rowId = first;
    for (let next = 2; used.has(rowId) || (wasEverHere(rowId) && !isInRecipe(rowId)); next++) {
      rowId = `${first}-r${next}`;
    }
    used.add(rowId);
    return { rowId, isHere: isInRecipe(rowId) };
  };
}

function isUntouchedSample({ id, createdAt, updatedAt, favoriteAt }: BackupRecipe): boolean {
  return id.startsWith(SAMPLE_ID_PREFIX) && updatedAt === createdAt && favoriteAt === undefined;
}

/** Finds the recipe of this device that each one of the file is. */
function createRecipeFinder(
  store: AppStore,
  history: RowHistory,
  recipes: readonly BackupRecipe[],
): (id: string) => string {
  const isHere = (id: string) => store.hasRow('recipes', id);
  const wasEverHere = (id: string) => history.wasEverHere('recipes', id);
  // Those with the same id go first, so that two of the file are never the same one here.
  const taken = new Set(recipes.map(({ id }) => id).filter(isHere));
  const byOriginal = new Map<string, string[]>();
  for (const id of store.getRowIds('recipes')) {
    const { original } = parseId(id);
    byOriginal.set(original, [...(byOriginal.get(original) ?? []), id]);
  }
  const lastEdit = (id: string) => store.getCell('recipes', id, 'updatedAt') ?? 0;

  return (id) => {
    if (isHere(id)) {
      return id;
    }
    // It may be here with another id, from before it was deleted or after it came back.
    const [other] = (byOriginal.get(parseId(id).original) ?? [])
      .filter((candidate) => !taken.has(candidate))
      .sort((a, b) => lastEdit(b) - lastEdit(a));
    const found =
      other ?? (wasEverHere(id) ? nextId(id, (next) => taken.has(next) || wasEverHere(next)) : id);
    taken.add(found);
    return found;
  };
}

function planRecipe(
  store: AppStore,
  history: RowHistory,
  recipe: BackupRecipe,
  id: string,
): PlannedRecipe {
  const isHere = store.hasRow('recipes', id);
  const hasPhoto = recipe.photo !== undefined || recipe.photoUrl !== undefined;
  const hasPhotoHere = isHere && store.getCell('recipes', id, 'photoUri') !== '';
  const planned = { recipe, id, takesPhoto: hasPhoto && !hasPhotoHere };
  if (!isHere) {
    const wasDeleted = id !== recipe.id;
    return wasDeleted && isUntouchedSample(recipe)
      ? { ...planned, action: 'deletedSample', takesPhoto: false }
      : { ...planned, action: wasDeleted ? 'comesBack' : 'new' };
  }
  const updatedHere = store.getCell('recipes', id, 'updatedAt') ?? 0;
  if (recipe.updatedAt !== updatedHere) {
    return { ...planned, action: recipe.updatedAt > updatedHere ? 'update' : 'newerHere' };
  }
  const isMissing = (tableId: LineTable, lines: readonly Readonly<{ id: string }>[]) => {
    const find = createLineFinder(store, history, tableId);
    return lines.some((line) => !find(line.id, { from: recipe.id, to: id }).isHere);
  };
  const isBroken =
    isMissing('recipeIngredients', recipe.ingredients) || isMissing('recipeSteps', recipe.steps);
  return { ...planned, action: isBroken ? 'repaired' : 'same' };
}

/**
 * What restoring this backup would do on this device now. It changes nothing.
 *
 * `updatedAt` tells which edit is the most recent. Every edit of the app moves it
 * forward, whatever the clock says (`updateRecipe`), and it syncs with the recipe.
 */
export function planRestore(store: AppStore, { recipes, weeks }: BackupData): RestorePlan {
  const history = createRowHistory(store);
  const findRecipe = createRecipeFinder(store, history, recipes);
  const usedWeeks = new Set(
    [
      ...Object.values(store.getTable('menuItems')),
      ...Object.values(store.getTable('mealsOut')),
      ...Object.values(store.getTable('groceryItems')),
    ].map(({ menuId }) => menuId),
  );
  return {
    recipes: recipes.map((recipe) => planRecipe(store, history, recipe, findRecipe(recipe.id))),
    weeks: weeks.filter(({ weekStart }) => !usedWeeks.has(menuIdForWeek(weekStart))),
  };
}
