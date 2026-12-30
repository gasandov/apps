import type { CellOrUndefined } from 'tinybase';

import type { AppSchemas } from './create-store';
import {
  allCells,
  type ById,
  type Cells,
  type Changes,
  mapIds,
  type RowHashes,
  type Stamp,
  type StampedStore,
} from './mergeable-stamps';
import { SAMPLE_ID_PREFIX } from './sample-recipes';
import { cellSyncs } from './synced-data';

/**
 * "The deletion wins" (decision 0024).
 *
 * TinyBase merges cell by cell, so a row deleted in one place and edited in
 * another ends up half deleted: only the edited cells are left. This finds
 * those rows and deletes the rest of them. It works on the saved store and on
 * the relay, and needs no clock.
 */

type Tables = AppSchemas[0];

/**
 * How to tell that a row was deleted:
 * - `marker`: a cell that is only written when the row is created. If it was
 *   deleted, so was the row, whatever else was edited later. A cell that an edit
 *   may write can't be one: the edit would hide the deletion.
 * - `recipe`: where the row says which recipe it belongs to, as it goes with it.
 */
type TableRule<CellId extends string = string> = Readonly<{
  marker: CellId;
  recipe?: 'rowId' | 'recipeId';
}>;

/** A new table doesn't compile until it is listed. */
const TABLE_RULES: {
  [TableId in keyof Tables]: TableRule<keyof Tables[TableId] & string> | undefined;
} = {
  recipes: { marker: 'createdAt' },
  recipeIngredients: { marker: 'recipeId', recipe: 'recipeId' },
  recipeSteps: { marker: 'recipeId', recipe: 'recipeId' },
  recipePhotos: { marker: 'recipeId', recipe: 'recipeId' },
  photoPlaces: undefined, // Nothing deletes them.
  photosWaiting: undefined,
  // Nothing in the app adds, edits or deletes these rows yet. Whatever does must
  // first choose a marker: a name may be corrected, so it isn't one.
  ingredients: undefined,
  favorites: { marker: 'createdAt', recipe: 'rowId' },
  menus: { marker: 'weekStart' },
  menuItems: { marker: 'menuId', recipe: 'recipeId' },
  mealsOut: { marker: 'menuId' },
  groceryItems: { marker: 'menuId' },
  chefMessages: { marker: 'createdAt' },
  recipeMessages: { marker: 'recipeId', recipe: 'recipeId' },
};

// A Map, as ids from the server may be anything, even the name of an object's own method.
const tableRules = new Map<string, TableRule | undefined>(Object.entries(TABLE_RULES));

/** What the last check saw, so that the next one only looks at what changed since. */
export type CheckedRows = Readonly<{
  tables: ById<number>;
  rows: RowHashes;
  /** When each deleted recipe was deleted. */
  deletedRecipes: ReadonlyMap<string, string>;
}>;

export type DeletionCheck = Readonly<{
  /** Deletes what is left of deleted rows. Empty if there is nothing to do. */
  changes: Changes;
  /**
   * What was left of each deleted recipe, by id: the edits that lose. Has the
   * title only if that was one of them.
   */
  lostRecipes: Record<string, Cells>;
  /** Pass it to the next check of this store, once the changes are applied. */
  checked: CheckedRows;
}>;

type StampedCells = ById<Stamp<CellOrUndefined>>;

/** When a cell was deleted; undefined if it wasn't, or was never there. */
function deletionTime(stamp: Stamp<CellOrUndefined> | undefined): string | undefined {
  // No time means a default of the schema, not something that happened.
  return stamp?.[0] === undefined ? stamp?.[1] || undefined : undefined;
}

/** Whether a row is of a sample recipe, the only ones that can come back (see `first-sync.ts`). */
function isOfSample(tableId: string, rowId: string, recipeId: unknown): boolean {
  return [rowId, recipeOfRow(tableId, rowId, recipeId)].some((id) =>
    id?.startsWith(SAMPLE_ID_PREFIX),
  );
}

/**
 * When a row was deleted; undefined if it wasn't. The marker says so, except in a
 * sample: one device may bring it back while another one deletes it, and TinyBase
 * keeps the newest of each cell. Then the marker can be back and a newer deletion
 * have taken the title. No edit deletes a single cell, so any deletion after the
 * marker's time is one of the whole row. Cells that never sync don't count: what
 * is left of them says nothing about the others.
 */
function rowDeletedAt(
  tableId: string,
  rowId: string,
  marker: string,
  cells: StampedCells,
): string | undefined {
  const markerDeletedAt = deletionTime(cells[marker]);
  if (markerDeletedAt !== undefined || !isOfSample(tableId, rowId, cells.recipeId?.[0])) {
    return markerDeletedAt;
  }
  return Object.entries(cells)
    .map(([cellId, stamp]) => (cellSyncs(tableId, cellId) ? deletionTime(stamp) : undefined))
    .reduce(
      (last, time) =>
        time !== undefined && time > (last ?? cells[marker]?.[1] ?? '') ? time : last,
      undefined,
    );
}

/** After every id that TinyBase gives a store, so it makes the last time of an instant. */
const LAST_STORE_ID = 'zzzzz';

/**
 * A time for deleting a cell: that of the deletion, or just after the cell's own
 * time if that is newer. It doesn't come from a clock, so a wrong one can't make
 * this fail, and every device and tab gets the same result without exchanging
 * anything. TinyBase's times are text that sorts in order: when, a counter, and
 * the id of the store.
 */
function timeToDelete(deletedAt: string, cellTime: string): string {
  return deletedAt > cellTime
    ? deletedAt
    : `${cellTime.slice(0, -LAST_STORE_ID.length)}${LAST_STORE_ID}`;
}

/**
 * Calls `action` with each of these rows and all its cells, deleted ones and
 * those this version doesn't know included.
 */
function forEachRow(
  store: StampedStore,
  rows: ById<Record<string, unknown>>,
  action: (tableId: string, rowId: string, cells: StampedCells) => void,
): void {
  for (const [tableId, table] of Object.entries(allCells(store, rows))) {
    for (const [rowId, cells] of Object.entries(table ?? {})) {
      action(tableId, rowId, cells ?? {});
    }
  }
}

/** The recipe a row belongs to, if any. */
function recipeOf({ recipe }: TableRule, rowId: string, recipeId: unknown): string | undefined {
  const id = recipe === 'recipeId' ? recipeId : rowId;
  return recipe !== undefined && typeof id === 'string' ? id : undefined;
}

/**
 * Whether the row's marker is there for sure, so the row isn't deleted. A deleted
 * marker isn't in the store, or shows the schema's default, which is empty or 0.
 * Asking this first is several times faster than reading the stamps of tens of
 * thousands of rows.
 */
export function hasMarker(store: StampedStore, tableId: string, rowId: string): boolean {
  const marker = tableRules.get(tableId)?.marker;
  return marker !== undefined && Boolean(store.getCell(tableId, rowId, marker));
}

/**
 * The recipe whose deletion takes this row with it, the row itself if it is one.
 * `recipeId` is what the row's cell of that name says, if it has one.
 */
export function recipeOfRow(tableId: string, rowId: string, recipeId: unknown): string | undefined {
  const rule = tableRules.get(tableId);
  return tableId === 'recipes' ? rowId : rule && recipeOf(rule, rowId, recipeId);
}

type DeletionTimes = Readonly<{ hash?: number; times: ReadonlySet<string> }>;
const lastDeletionTimes = new WeakMap<StampedStore, DeletionTimes>();

/**
 * When each deleted recipe was deleted, which is also the time of all that its deletion took
 * with it: `checkDeletions` and `deleteMarkedRecipes` write it in every cell that isn't newer.
 * Without samples, as they may come back, nor their copies from a backup (`restored-1-sample-…`),
 * whose times may be those of a line taken away from the sample itself. Read again only if some
 * recipe changed.
 */
export function recipeDeletionTimes(store: StampedStore): ReadonlySet<string> {
  const hash = store.getMergeableTableHashes().recipes;
  const last = lastDeletionTimes.get(store);
  if (last !== undefined && last.hash === hash) {
    return last.times;
  }
  const deleted = mapIds(store.getMergeableRowHashes({ recipes: -1 }), (hashes, tableId) =>
    mapIds(hashes, (rowHash, id) =>
      hasMarker(store, tableId, id) || id.includes(SAMPLE_ID_PREFIX) ? undefined : rowHash,
    ),
  );
  const times = new Set<string>();
  forEachRow(store, deleted, (_tableId, _id, { createdAt }) => {
    const time = deletionTime(createdAt);
    if (time !== undefined) {
      times.add(time);
    }
  });
  lastDeletionTimes.set(store, { hash, times });
  return times;
}

/** The rows that aren't the same as in the last check, all of them the first time. */
function changedSince(last: CheckedRows | undefined, rows: RowHashes): RowHashes {
  return mapIds(rows, (hashes, tableId) => {
    const lastHashes = last?.rows[tableId];
    return hashes === lastHashes
      ? undefined
      : mapIds(hashes, (hash, rowId) => (hash === lastHashes?.[rowId] ? undefined : hash));
  });
}

/** The cells to delete in a row that was deleted, which are those still there. */
export function deleteRest(left: Cells, deletedAt: string): Cells {
  return mapIds(left, ([, time = '']): Cells[string] => [undefined, timeToDelete(deletedAt, time)]);
}

/**
 * Finds what is left of deleted rows, and the rows of deleted recipes. A row
 * whose recipe is only missing is left alone: the recipe may be on its way.
 * Changes nothing itself.
 */
export function checkDeletions(store: StampedStore, last?: CheckedRows): DeletionCheck {
  const tables = mapIds(store.getMergeableTableHashes(), (hash, tableId) =>
    tableRules.get(tableId) === undefined ? undefined : hash,
  );
  const rows: RowHashes = {
    ...last?.rows,
    // Only has the tables that aren't the same as last time, with all their rows.
    ...store.getMergeableRowHashes(mapIds(tables, (_hash, id) => last?.tables[id] ?? -1)),
  };
  const changedRows = changedSince(last, rows);

  const deletedRecipes = new Map(last?.deletedRecipes);
  const changedRecipes = Object.keys(changedRows.recipes ?? {});
  // They may not be deleted any more: recipes with a fixed id can be added again.
  changedRecipes.forEach((id) => deletedRecipes.delete(id));
  // A row of a sample is always read: it may be deleted although it has its marker.
  const mayBeDeleted = (tableId: string, rowId: string, recipeId?: unknown) =>
    !hasMarker(store, tableId, rowId) || isOfSample(tableId, rowId, recipeId);
  const toRead = changedRecipes.filter((id) => mayBeDeleted('recipes', id));
  forEachRow(
    store,
    { recipes: Object.fromEntries(toRead.map((id) => [id, {}])) },
    (_tableId, id, cells) => {
      const time = rowDeletedAt('recipes', id, TABLE_RULES.recipes?.marker ?? '', cells);
      if (time !== undefined) {
        deletedRecipes.set(id, time);
      }
    },
  );
  const newlyDeleted = [...deletedRecipes.keys()].some((id) => !last?.deletedRecipes.has(id));

  const rowsToCheck = mapIds(rows, (hashes, tableId) => {
    const rule = tableRules.get(tableId);
    // The rows of a recipe that was just deleted may not have changed themselves.
    const candidates =
      newlyDeleted && rule?.recipe !== undefined ? hashes : (changedRows[tableId] ?? {});
    return (
      rule &&
      mapIds(candidates, (hash, rowId) => {
        const recipeIdCell = store.getCell(tableId, rowId, 'recipeId');
        const recipeId = recipeOf(rule, rowId, recipeIdCell);
        const recipeIsDeleted = recipeId !== undefined && deletedRecipes.has(recipeId);
        return recipeIsDeleted || mayBeDeleted(tableId, rowId, recipeIdCell) ? hash : undefined;
      })
    );
  });

  const lostRecipes: Record<string, Cells> = {};
  const changes: Changes = {};
  forEachRow(store, rowsToCheck, (tableId, rowId, cells) => {
    const rule = tableRules.get(tableId);
    if (rule === undefined) {
      return; // Never happens: only tables with a rule are checked.
    }
    const recipeId = recipeOf(rule, rowId, cells.recipeId?.[0]);
    const deletedAt =
      rowDeletedAt(tableId, rowId, rule.marker, cells) ?? deletedRecipes.get(recipeId ?? '');
    const left = mapIds(cells, (stamp) => (stamp[0] === undefined ? undefined : stamp));
    if (deletedAt !== undefined && Object.keys(left).length > 0) {
      (changes[tableId] ??= {})[rowId] = deleteRest(left, deletedAt);
      if (tableId === 'recipes') {
        lostRecipes[rowId] = left;
      }
    }
  });
  return { changes, lostRecipes, checked: { tables, rows, deletedRecipes } };
}

/**
 * Deletes for good some recipes that were recently deleted, with all their rows. Merge
 * it, as if it came from another device. Changes nothing itself.
 *
 * It has the time of when each was marked as deleted, never that of now. So devices that
 * do it at once, or one after the other, write exactly the same, and the notice about
 * lost edits can still tell which ones are newer than the deletion.
 */
export function deleteMarkedRecipes(store: StampedStore, recipeIds: readonly string[]): Changes {
  const marks = allCells(store, {
    recipes: Object.fromEntries(recipeIds.map((id) => [id, true])),
  }).recipes;
  const times = new Map(
    Object.entries(marks ?? {}).flatMap(([id, cells]) => {
      const [value, time] = cells?.deletedAt ?? [];
      return value && time ? [[id, time] as const] : [];
    }),
  );
  const timeOfRow = (tableId: string, rowId: string) =>
    times.get(recipeOfRow(tableId, rowId, store.getCell(tableId, rowId, 'recipeId')) ?? '');
  // No hash is -1: gets all.
  const rows = mapIds(
    store.getMergeableRowHashes(mapIds(store.getMergeableTableHashes(), () => -1)),
    (hashes, tableId) =>
      mapIds(hashes, (hash, rowId) => (timeOfRow(tableId, rowId) === undefined ? undefined : hash)),
  );
  return mapIds(allCells(store, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells, rowId) => {
      const left = mapIds(cells, (stamp) => (stamp[0] === undefined ? undefined : stamp));
      return deleteRest(left, timeOfRow(tableId, rowId) ?? '');
    }),
  );
}
