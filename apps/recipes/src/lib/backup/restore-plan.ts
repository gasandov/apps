import type { AppSchemas, AppStore } from '@/store/create-store';
import { menuIdForWeek } from '@/store/menus';
import { isRecentlyDeleted } from '@/store/recently-deleted';
import { photosToShow } from '@/store/recipe-photos';
import { SAMPLE_ID_PREFIX } from '@/store/sample-recipes';

import type { BackupData, BackupRecipe, BackupWeek } from './backup-json';

/**
 * - `new`: this device never had it.
 * - `update`: it is here, and the file has a later edit.
 * - `same`: it is here, with the same date and as many lines and steps.
 * - `repaired`: as `same`, but it has fewer lines or steps here, as when two devices
 *   edited it at the same time. Those that it doesn't have are added, each in its place.
 * - `newerHere`: it is here with a later edit, so it stays as it is.
 * - `comesBack`: it was deleted for good here, or on a device that syncs with this one.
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
  /** It is recently deleted here and not in the file, so it is recovered, whatever the action. */
  isRecovered: boolean;
  /**
   * It is recently deleted in the file, and here if it is here, and that is how it ends. One
   * that isn't deleted here is never deleted because of the file.
   */
  endsDeleted: boolean;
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

type Line = Readonly<{ id: string }>;

export type FoundLine = Readonly<{ rowId: string; isHere: boolean }>;

/** The lines or steps of each recipe that the store has, by recipe and in order. */
function lineIdsByRecipe(store: AppStore, tableId: LineTable): ReadonlyMap<string, string[]> {
  const ids = new Map<string, string[]>();
  const rows = Object.entries(store.getTable(tableId));
  for (const [rowId, { recipeId }] of rows.sort(([, a], [, b]) => a.position - b.position)) {
    const ofRecipe = ids.get(recipeId) ?? [];
    ofRecipe.push(rowId);
    ids.set(recipeId, ofRecipe);
  }
  return ids;
}

/** What a line or step says, whatever its id and its place. */
function contentOf(line: object): string {
  const {
    id: _id,
    recipeId: _recipeId,
    position: _position,
    ...cells
  }: Record<string, unknown> = {
    ...line,
  };
  return JSON.stringify(Object.entries(cells).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * Finds the row of this device for each line or step of a planned recipe, or an id for
 * a new one. An id that was deleted, or belongs to another recipe, is never used.
 */
export function createLineFinder(store: AppStore, history: RowHistory, tableId: LineTable) {
  type Recipe = Readonly<{ from: string; to: string }>;
  const wasEverHere = (rowId: string) => history.wasEverHere(tableId, rowId);
  const idsHere = lineIdsByRecipe(store, tableId);
  const used = new Set<string>();

  /** The first id for this line that is free, or that `canReuse` accepts. */
  function claim(id: string, recipe: Recipe, canReuse: (rowId: string) => boolean): string {
    const first = idInRecipe(id, recipe, wasEverHere);
    let rowId = first;
    for (let next = 2; used.has(rowId) || (wasEverHere(rowId) && !canReuse(rowId)); next++) {
      rowId = `${first}-r${next}`;
    }
    used.add(rowId);
    return rowId;
  }

  return {
    idsHere: (recipeId: string): readonly string[] => idsHere.get(recipeId) ?? [],
    /** The same row for the same id, to write in it what the file says. */
    byId(lines: readonly Line[], recipe: Recipe): FoundLine[] {
      const isHere = (rowId: string) => store.getCell(tableId, rowId, 'recipeId') === recipe.to;
      return lines.map(({ id }) => {
        const rowId = claim(id, recipe, isHere);
        return { rowId, isHere: isHere(rowId) };
      });
    },
    /**
     * A row that says the same, whatever its id, to add only what is missing. An edit
     * writes each line in the row that had its place, so if the first of three is removed
     * it is the id of the last that goes, and the others now say something else.
     */
    byContent(lines: readonly Line[], recipe: Recipe): FoundLine[] {
      const left = new Map<string, string[]>();
      for (const rowId of idsHere.get(recipe.to) ?? []) {
        const content = contentOf(store.getRow(tableId, rowId));
        left.set(content, [...(left.get(content) ?? []), rowId]);
      }
      return lines.map((line) => {
        const same = left.get(contentOf(line))?.shift();
        return same === undefined
          ? { rowId: claim(line.id, recipe, () => false), isHere: false }
          : { rowId: same, isHere: true };
      });
    },
  };
}

export type LineFinder = ReturnType<typeof createLineFinder>;

/**
 * If a recipe with the same date lost some of these here. By how many there are: two
 * edits that met may also have mixed the texts, and those stay as they are.
 */
export const hasLostLines = (find: LineFinder, recipeId: string, lines: readonly Line[]) =>
  find.idsHere(recipeId).length < lines.length;

function isUntouchedSample({ id, createdAt, updatedAt, favoriteAt }: BackupRecipe): boolean {
  return id.startsWith(SAMPLE_ID_PREFIX) && updatedAt === createdAt && favoriteAt === undefined;
}

/** Finds the recipe of this device that each one of the file is, by its id in the file. */
function findRecipes(
  store: AppStore,
  history: RowHistory,
  recipes: readonly BackupRecipe[],
): ReadonlyMap<string, string> {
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

  function find(id: string): string {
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
  }
  // The latest first, on both sides. If the file has two versions of a recipe that were
  // deleted here, restoring again must not swap them: one would be written over the other.
  const latestFirst = [...recipes].sort((a, b) => b.updatedAt - a.updatedAt);
  return new Map(latestFirst.map(({ id }) => [id, find(id)]));
}

function planRecipe(
  store: AppStore,
  {
    findLine,
    findStep,
    isInCloud,
  }: Readonly<{
    findLine: LineFinder;
    findStep: LineFinder;
    /** Whether the recipe's photo is one of the space that this device may not have yet. */
    isInCloud: (id: string) => boolean;
  }>,
  recipe: BackupRecipe,
  id: string,
): PlannedRecipe {
  const isHere = store.hasRow('recipes', id);
  const hasPhoto = recipe.photo !== undefined || recipe.photoUrl !== undefined;
  const hasPhotoHere = isHere && (store.getCell('recipes', id, 'photoUri') !== '' || isInCloud(id));
  const isDeletedHere = isRecentlyDeleted(store, id);
  const isDeletedInFile = recipe.deletedAt !== undefined;
  const planned = {
    recipe,
    id,
    takesPhoto: hasPhoto && !hasPhotoHere,
    isRecovered: isDeletedHere && !isDeletedInFile,
    endsDeleted: isDeletedInFile && (!isHere || isDeletedHere),
  };
  const wasDeletedForGood = !isHere && id !== recipe.id;
  if ((wasDeletedForGood || planned.isRecovered) && isUntouchedSample(recipe)) {
    return { ...planned, action: 'deletedSample', takesPhoto: false, isRecovered: false };
  }
  if (!isHere) {
    return { ...planned, action: wasDeletedForGood ? 'comesBack' : 'new' };
  }
  const updatedHere = store.getCell('recipes', id, 'updatedAt') ?? 0;
  if (recipe.updatedAt !== updatedHere) {
    return { ...planned, action: recipe.updatedAt > updatedHere ? 'update' : 'newerHere' };
  }
  const isBroken =
    hasLostLines(findLine, id, recipe.ingredients) || hasLostLines(findStep, id, recipe.steps);
  return { ...planned, action: isBroken ? 'repaired' : 'same' };
}

/**
 * What restoring this backup would do on this device now. It changes nothing. `spaceId` is that of
 * `SyncAccess`.
 *
 * `updatedAt` tells which edit is the most recent. Every edit of the app moves it
 * forward, whatever the clock says (`updateRecipe`), and it syncs with the recipe.
 */
export function planRestore(
  store: AppStore,
  { recipes, weeks }: BackupData,
  spaceId?: string,
): RestorePlan {
  const history = createRowHistory(store);
  const shown = photosToShow(store, spaceId);
  const ids = findRecipes(store, history, recipes);
  const finders = {
    findLine: createLineFinder(store, history, 'recipeIngredients'),
    findStep: createLineFinder(store, history, 'recipeSteps'),
    isInCloud: (id: string) => shown.get(id)?.shown !== undefined,
  };
  const usedWeeks = new Set(
    [
      // One of a deleted recipe doesn't show, so the week looks empty.
      ...Object.values(store.getTable('menuItems')).filter(
        ({ recipeId }) => !isRecentlyDeleted(store, recipeId),
      ),
      ...Object.values(store.getTable('mealsOut')),
      ...Object.values(store.getTable('groceryItems')),
    ].map(({ menuId }) => menuId),
  );
  return {
    recipes: recipes.map((recipe) =>
      planRecipe(store, finders, recipe, ids.get(recipe.id) ?? recipe.id),
    ),
    weeks: weeks.filter(({ weekStart }) => !usedWeeks.has(menuIdForWeek(weekStart))),
  };
}
