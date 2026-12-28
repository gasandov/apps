import type { AppSchemas, AppStore } from '@/store/create-store';
import { menuIdForWeek } from '@/store/menus';
import { SAMPLE_ID_PREFIX } from '@/store/sample-recipes';

import type { BackupData, BackupRecipe, BackupWeek } from './backup-json';

/**
 * - `new`: this device never had it.
 * - `update`: it is here, and the file has a later edit.
 * - `same`: it is here, with the same date.
 * - `newerHere`: it is here with a later edit, so it stays as it is.
 * - `comesBack`: it was deleted here, or on a device that syncs with this one.
 * - `deletedSample`: a sample recipe that nobody edited and was deleted here. It stays deleted.
 */
export type RestoreAction = 'new' | 'update' | 'same' | 'newerHere' | 'comesBack' | 'deletedSample';

export type PlannedRecipe = Readonly<{
  recipe: BackupRecipe;
  action: RestoreAction;
  /** The recipe of this device that it is or will be. Not always the id in the file. */
  id: string;
  /**
   * Whether its photo is taken from the file. Also for a recipe that stays as it is
   * but has no photo here, as after syncing, which doesn't bring photos.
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
 * The id to restore a row with: its own, unless `isTaken`.
 *
 * A deleted row can't come back with its id. Devices that sync keep its deletion, and
 * may apply it again to what they still get from others, cell by cell. A new id has no
 * past. It is made from the old one and not at random, so that restoring again, here
 * or on another device, finds the same recipe instead of adding one more.
 */
export function idToRestore(id: string, isTaken: (id: string) => boolean): string {
  const [, number = '0', original = id] = RESTORED_ID.exec(id) ?? [];
  let candidate = id;
  for (let next = Number(number) + 1; isTaken(candidate); next++) {
    candidate = `restored-${next}-${original}`;
  }
  return candidate;
}

function isUntouchedSample({ id, createdAt, updatedAt, favoriteAt }: BackupRecipe): boolean {
  return id.startsWith(SAMPLE_ID_PREFIX) && updatedAt === createdAt && favoriteAt === undefined;
}

function planRecipe(store: AppStore, history: RowHistory, recipe: BackupRecipe): PlannedRecipe {
  const isHere = (id: string) => store.hasRow('recipes', id);
  const id = idToRestore(
    recipe.id,
    (candidate) => history.wasEverHere('recipes', candidate) && !isHere(candidate),
  );
  const hasPhoto = recipe.photo !== undefined || recipe.photoUrl !== undefined;
  if (!isHere(id)) {
    const wasDeleted = id !== recipe.id;
    return wasDeleted && isUntouchedSample(recipe)
      ? { recipe, id, action: 'deletedSample', takesPhoto: false }
      : { recipe, id, action: wasDeleted ? 'comesBack' : 'new', takesPhoto: hasPhoto };
  }
  const updatedHere = store.getCell('recipes', id, 'updatedAt') ?? 0;
  if (recipe.updatedAt > updatedHere) {
    return { recipe, id, action: 'update', takesPhoto: hasPhoto };
  }
  const hasPhotoHere = store.getCell('recipes', id, 'photoUri') !== '';
  return {
    recipe,
    id,
    action: recipe.updatedAt === updatedHere ? 'same' : 'newerHere',
    takesPhoto: hasPhoto && !hasPhotoHere,
  };
}

/**
 * Two recipes of the file may be the same one here: one that came back once, and
 * was deleted again. Then the most recent counts.
 */
function onePerId(recipes: readonly PlannedRecipe[]): PlannedRecipe[] {
  const byId = new Map<string, PlannedRecipe>();
  for (const planned of recipes) {
    const other = byId.get(planned.id);
    if (other === undefined || planned.recipe.updatedAt > other.recipe.updatedAt) {
      byId.set(planned.id, planned);
    }
  }
  return [...byId.values()];
}

/**
 * What restoring this backup would do on this device now. It changes nothing.
 *
 * `updatedAt` tells which edit is the most recent. Every edit of the app moves it
 * forward, whatever the clock says (`updateRecipe`), and it syncs with the recipe.
 */
export function planRestore(store: AppStore, { recipes, weeks }: BackupData): RestorePlan {
  const history = createRowHistory(store);
  const usedWeeks = new Set(
    [
      ...Object.values(store.getTable('menuItems')),
      ...Object.values(store.getTable('mealsOut')),
      ...Object.values(store.getTable('groceryItems')),
    ].map(({ menuId }) => menuId),
  );
  return {
    recipes: onePerId(recipes.map((recipe) => planRecipe(store, history, recipe))),
    weeks: weeks.filter(({ weekStart }) => !usedWeeks.has(menuIdForWeek(weekStart))),
  };
}
