import type { CellOrUndefined } from 'tinybase';

import { MAX_AHEAD_MS, timeJustAfter, timeOf } from '@/store/change-times';
import type { AppStore } from '@/store/create-store';
import { allCells, type Cells, type Changes } from '@/store/mergeable-stamps';
import { mealOutRowId, menuIdForWeek } from '@/store/menus';

import type { BackupData, BackupRecipe, BackupWeek } from './backup-json';
import {
  createLineFinder,
  createRowHistory,
  idInRecipe,
  type LineTable,
  type PlannedRecipe,
  type RestorePlan,
  type RowHistory,
} from './restore-plan';

/**
 * Loses to anything else. What tells that a row is there (the `marker` of
 * `deletion-rule.ts`) always gets it, so that a deletion made elsewhere wins whole. Any
 * other time could be between that deletion and an edit, and leave half a recipe.
 */
const OLDEST_TIME = timeOf(1);

type Row = Readonly<Record<string, CellOrUndefined>>;

type Writer = Readonly<{
  /** Adds a row that the store never had. */
  addRow: (tableId: string, rowId: string, marker: Row, cells: Row, time: string) => void;
  /** Changes the cells that are different in a row that the store has. */
  updateRow: (tableId: string, rowId: string, cells: Row, time: string) => void;
  changes: Changes;
}>;

function createWriter(store: AppStore): Writer {
  const changes: Changes = {};
  const write = (tableId: string, rowId: string, cells: Cells) => {
    if (Object.keys(cells).length > 0) {
      (changes[tableId] ??= {})[rowId] = cells;
    }
  };
  const stamp = (row: Row, time: string): Cells =>
    Object.fromEntries(Object.entries(row).map(([id, value]) => [id, [value, time]]));
  return {
    changes,
    addRow: (tableId, rowId, marker, cells, time) =>
      write(tableId, rowId, { ...stamp(cells, time), ...stamp(marker, OLDEST_TIME) }),
    updateRow(tableId, rowId, cells, time) {
      const here = allCells(store, { [tableId]: { [rowId]: true } })[tableId]?.[rowId] ?? {};
      const changed = Object.entries(cells).flatMap(
        ([cellId, value]): [string, Cells[string]][] => {
          const [valueHere, timeHere = ''] = here[cellId] ?? [];
          // The date in the file decides, so it wins also over a time from a wrong clock.
          const winning = timeHere < time ? time : timeJustAfter(timeHere);
          return value === valueHere ? [] : [[cellId, [value, winning]]];
        },
      );
      write(tableId, rowId, Object.fromEntries(changed));
    },
  };
}

/** The rows of each recipe that the store has, by recipe. */
function rowIdsByRecipe(store: AppStore, tableId: LineTable) {
  const ids = new Map<string, string[]>();
  for (const [rowId, { recipeId }] of Object.entries(store.getTable(tableId))) {
    const ofRecipe = ids.get(recipeId) ?? [];
    ofRecipe.push(rowId);
    ids.set(recipeId, ofRecipe);
  }
  return ids;
}

/**
 * Writes the lines or steps of a planned recipe. Those that it has here and not in the
 * file go, as with any edit, but only if the file has a later one.
 */
function createLineWriter(
  store: AppStore,
  history: RowHistory,
  writer: Writer,
  tableId: LineTable,
) {
  const find = createLineFinder(store, history, tableId);
  const idsHere = rowIdsByRecipe(store, tableId);
  return (
    { recipe, id: recipeId, action }: PlannedRecipe,
    rows: readonly (Row & Readonly<{ id: string }>)[],
    time: string,
  ) => {
    const isRepair = action === 'repaired';
    const left = new Set(isRepair ? [] : idsHere.get(recipeId));
    rows.forEach(({ id, ...cells }, position) => {
      const { rowId, isHere } = find(id, { from: recipe.id, to: recipeId });
      left.delete(rowId);
      if (!isHere) {
        writer.addRow(tableId, rowId, { recipeId }, { ...cells, position }, time);
      } else if (!isRepair) {
        writer.updateRow(tableId, rowId, { ...cells, position }, time);
      }
    });
    for (const rowId of left) {
      const cells = allCells(store, { [tableId]: { [rowId]: true } })[tableId]?.[rowId] ?? {};
      const deleted = Object.keys(cells).map((cellId) => [cellId, undefined]);
      writer.updateRow(tableId, rowId, Object.fromEntries(deleted), time);
    }
  };
}

/** The cells that an edit writes. */
function editedCells({
  id: _id,
  createdAt: _createdAt,
  photo: _photo,
  photoUrl: _photoUrl,
  favoriteAt: _favoriteAt,
  ingredients: _ingredients,
  steps: _steps,
  ...cells
}: BackupRecipe) {
  return cells;
}

function addWeek(
  store: AppStore,
  history: RowHistory,
  writer: Writer,
  { weekStart, dishes, mealsOut, extras }: BackupWeek,
  recipeIds: ReadonlyMap<string, string>,
  time: string,
) {
  const menuId = menuIdForWeek(weekStart);
  if (!store.hasRow('menus', menuId)) {
    writer.addRow('menus', menuId, { weekStart }, { generatedBy: 'user' }, OLDEST_TIME);
  }
  for (const { id, recipeId, ...placement } of dishes) {
    const to = recipeIds.get(recipeId);
    if (to === undefined) {
      continue;
    }
    const wasEverHere = (dishId: string) => history.wasEverHere('menuItems', dishId);
    const dishId = idInRecipe(id, { from: recipeId, to }, wasEverHere);
    // What was taken off the menu or the list here stays off.
    if (!wasEverHere(id) && !wasEverHere(dishId)) {
      writer.addRow('menuItems', dishId, { menuId }, { ...placement, recipeId: to }, time);
    }
  }
  for (const { day, meal } of mealsOut) {
    const rowId = mealOutRowId(weekStart, day, meal);
    if (!history.wasEverHere('mealsOut', rowId)) {
      writer.addRow('mealsOut', rowId, { menuId }, { day, meal }, time);
    }
  }
  for (const { id, name, quantity, ...ticks } of extras) {
    if (!history.wasEverHere('groceryItems', id)) {
      const item = { ingredientName: name, totalQuantity: quantity, extra: true };
      writer.addRow('groceryItems', id, { menuId }, { ...item, ...ticks }, time);
    }
  }
}

/** What to write for each recipe's `photoUri`, by the id in the plan. */
export type RestoredPhotos = ReadonlyMap<string, string>;

/**
 * The changes that carry out a plan, to merge all at once. They change nothing by
 * themselves, and must be merged before the store changes.
 *
 * Everything gets the time of the edit that it comes from, never that of now: the
 * file is like one more device that made its edits back then. So if the device syncs
 * later with a space that has newer edits, those win over an old backup.
 */
export function changesToRestore(
  store: AppStore,
  { recipes, weeks }: RestorePlan,
  { createdAt }: Pick<BackupData, 'createdAt'>,
  photoUris: RestoredPhotos,
  now: number,
): Changes {
  const history = createRowHistory(store);
  const writer = createWriter(store);
  const writeLines = createLineWriter(store, history, writer, 'recipeIngredients');
  const writeSteps = createLineWriter(store, history, writer, 'recipeSteps');
  // A date from the future is of a wrong clock and says nothing, so it wins over no other
  // edit. It would not sync until then either.
  const timeAt = (ms: number) =>
    ms > now + MAX_AHEAD_MS ? OLDEST_TIME : timeOf(Math.min(Math.max(1, ms), now));

  function restoreRecipe(planned: PlannedRecipe) {
    const { recipe, id, action } = planned;
    const time = timeAt(recipe.updatedAt);
    const photoUri = photoUris.get(id);
    const photo = photoUri === undefined ? {} : { photoUri };
    if (action === 'new' || action === 'comesBack') {
      const { createdAt: created } = recipe;
      const cells = { ...editedCells(recipe), ...photo };
      writer.addRow('recipes', id, { createdAt: created }, cells, time);
    } else {
      writer.updateRow(
        'recipes',
        id,
        action === 'update' ? { ...editedCells(recipe), ...photo } : photo,
        time,
      );
    }
    if (action !== 'same' && action !== 'newerHere') {
      writeLines(planned, recipe.ingredients, time);
      writeSteps(planned, recipe.steps, time);
    }
    if (recipe.favoriteAt !== undefined) {
      const markedAt = timeAt(recipe.favoriteAt);
      const [, changedHere = ''] =
        allCells(store, { favorites: { [id]: true } }).favorites?.[id]?.createdAt ?? [];
      // Unless the mark was put or taken off here later.
      if (changedHere < markedAt) {
        writer.updateRow('favorites', id, { createdAt: recipe.favoriteAt }, markedAt);
      }
    }
  }

  const restored = recipes.filter(({ action }) => action !== 'deletedSample');
  restored.forEach(restoreRecipe);
  const recipeIds = new Map(restored.map(({ recipe, id }) => [recipe.id, id]));
  weeks.forEach((week) => addWeek(store, history, writer, week, recipeIds, timeAt(createdAt)));
  return writer.changes;
}
