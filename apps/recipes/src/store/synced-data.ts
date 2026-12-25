import { type CellOrUndefined, createMergeableStore, type ValueOrUndefined } from 'tinybase';

import type { AppSchemas, AppStore } from './create-store';

/**
 * What syncs between devices, and the copy that keeps everything else at home
 * (decision 0028).
 *
 * The saved store never connects to a server. A second store does, the relay:
 * it is only in memory, is never saved, and holds nothing but what syncs.
 * `copyToRelay` runs after a change on the device, and `copyFromRelay` after a
 * change from the server. Every value keeps its original time stamp.
 *
 * Only tests use this until the sync client exists (task S4 of the spec).
 */

type Tables = AppSchemas[0];

/** Recipes choose cell by cell, as one of theirs stays on the device. Other tables choose whole. */
type TableChoices = {
  [TableId in keyof Tables]: TableId extends 'recipes'
    ? Record<keyof Tables[TableId], boolean>
    : boolean;
};

/** True for what syncs. A new table, recipe cell or value doesn't compile until it is listed. */
const SYNCED_TABLES = {
  recipes: {
    title: true,
    description: true,
    notes: true,
    cuisine: true,
    course: true,
    baseServings: true,
    prepMinutes: true,
    cookMinutes: true,
    // Points to a file that only this device has, so it never syncs (decision 0013).
    photoUri: false,
    sourceUrl: true,
    sourceType: true,
    createdAt: true,
    updatedAt: true,
  },
  recipeIngredients: true,
  recipeSteps: true,
  ingredients: true,
  favorites: true,
  menus: true,
  menuItems: true,
  mealsOut: true,
  groceryItems: true,
  // The chats stay on the device until task S10.
  chefMessages: false,
  recipeMessages: false,
} satisfies TableChoices;

const SYNCED_VALUES = {
  showBreakfast: true,
  showDinner: true,
  pantryStaples: true,
  colorScheme: false,
  // Says what this device did, not what the household has.
  sampleRecipesAdded: false,
  // The notice is about this device, so each one shows its own.
  storageNoticeDismissed: false,
} satisfies Record<keyof AppSchemas[1], boolean>;

/** Development mock recipes and their rows have ids that start with this, and never sync. */
export const MOCK_ID_PREFIX = 'mock-';

// A Map and Sets, as ids from the server may be anything, even the name of an object's own method.
const tableChoices = new Map<string, boolean | ReadonlySet<string>>(
  Object.entries(SYNCED_TABLES).map(([tableId, choice]) => [
    tableId,
    typeof choice === 'boolean' ? choice : idsThatSync(choice),
  ]),
);
const syncedValueIds = idsThatSync(SYNCED_VALUES);

function idsThatSync(choices: Readonly<Record<string, boolean>>): ReadonlySet<string> {
  return new Set(Object.keys(choices).filter((id) => choices[id]));
}

/** Ids that aren't in the lists, such as those of a newer app version, don't sync. */
function cellSyncs(tableId: string, cellId: string): boolean {
  const choice = tableChoices.get(tableId) ?? false;
  return typeof choice === 'boolean' ? choice : choice.has(cellId);
}

/** A thing with the time it was set. An undefined thing was deleted. */
type Stamp<Thing> = [thing: Thing, time?: string];
/** By id, where TinyBase may have nothing for an id. */
type ById<Thing> = Record<string, Thing | undefined>;
type RowHashes = ById<Record<string, number>>;
type CellHashes = ById<Record<string, ById<number>>>;

type Cells = Record<string, Stamp<CellOrUndefined>>;
type Values = Record<string, Stamp<ValueOrUndefined>>;
type TableStamp = Stamp<Record<string, Stamp<Cells>>>;
/** The cells to copy, by table and row. */
type Changes = Record<string, Record<string, Cells>>;

/**
 * The part of TinyBase's mergeable store that the copy needs. The saved store
 * has a schema and the relay has none; both fit this.
 */
interface CopyableStore {
  hasRow(tableId: string, rowId: string): boolean;
  getMergeableTableHashes(): ById<number>;
  getMergeableRowHashes(otherHashes: ById<number>): RowHashes;
  getMergeableCellHashes(otherHashes: RowHashes): CellHashes;
  getMergeableCellDiff(
    otherHashes: CellHashes,
  ): Stamp<ById<Stamp<Record<string, Stamp<ById<Stamp<CellOrUndefined>>>>>>>;
  getMergeableValueHashes(): ById<number>;
  getMergeableValueDiff(otherHashes: ById<number>): Stamp<ById<Stamp<ValueOrUndefined>>>;
  applyMergeableChanges(changes: [Stamp<Record<string, TableStamp>>, Stamp<Values>, 1]): unknown;
}

/** Creates the empty store to connect to the server. No schema, so it adds no default values. */
export function createRelay() {
  return createMergeableStore();
}

export type Relay = ReturnType<typeof createRelay>;

/**
 * How TinyBase starts the text it keeps for an object or array. No cell of this
 * app holds one, and a single one would make TinyBase refuse the whole copy.
 */
const OBJECT_MARK = '\uFFFD';

/** Values with no time are defaults from the schema, and each device has its own. */
function canCopy([thing, time]: Stamp<unknown>): boolean {
  return Boolean(time) && !(typeof thing === 'string' && thing.startsWith(OBJECT_MARK));
}

/** The same ids, each with what `change` returns for it. Ids it returns undefined for are left out. */
function mapIds<From, To>(
  things: ById<From>,
  change: (thing: From, id: string) => To | undefined,
): Record<string, To> {
  const changed: [string, To][] = [];
  for (const [id, thing] of Object.entries(things)) {
    const result = thing === undefined ? undefined : change(thing, id);
    if (result !== undefined) {
      changed.push([id, result]);
    }
  }
  return Object.fromEntries(changed);
}

/** For each synced table that isn't the same in both stores, the hashes in `from` of its changed rows. */
function differingRows(from: CopyableStore, to: CopyableStore): RowHashes {
  const otherTables = to.getMergeableTableHashes();
  const rows = from.getMergeableRowHashes(
    mapIds(from.getMergeableTableHashes(), (_hash, tableId) =>
      tableChoices.get(tableId) ? (otherTables[tableId] ?? 0) : undefined,
    ),
  );
  const otherRows = to.getMergeableRowHashes(mapIds(rows, () => -1)); // No hash is -1: gets all.
  return mapIds(rows, (hashes, tableId) =>
    mapIds(hashes, (hash, rowId) =>
      rowId.startsWith(MOCK_ID_PREFIX) || hash === otherRows[tableId]?.[rowId] ? undefined : hash,
    ),
  );
}

/** The cells of those rows that sync and aren't the same in `to`. */
function differingCells(from: CopyableStore, to: CopyableStore, rows: RowHashes): Changes {
  const otherCells = to.getMergeableCellHashes(rows);
  const [tables] = from.getMergeableCellDiff(
    mapIds(rows, (hashes, tableId) =>
      mapIds(hashes, (_hash, rowId) => otherCells[tableId]?.[rowId] ?? {}),
    ),
  );
  return mapIds(tables, ([tableRows], tableId) =>
    mapIds(tableRows, ([cells]) => {
      const synced = mapIds(cells, (stamp, cellId) =>
        cellSyncs(tableId, cellId) && canCopy(stamp) ? stamp : undefined,
      );
      return Object.keys(synced).length > 0 ? synced : undefined;
    }),
  );
}

/**
 * Deletes the photo links of the recipes that the relay has as deleted.
 *
 * The relay can't say it, as it knows nothing of photos. But a recipe is saved
 * with each of its cells, so a link left behind would bring it back, with no
 * title, the next time the app opens. The link gets the time of the deletion,
 * so a photo added after it stays: that is an edit against a deletion, which
 * task S4 settles.
 */
function photoDeletions(
  relay: CopyableStore,
  store: CopyableStore,
  recipeIds: readonly string[],
): Record<string, Cells> {
  // With no schema to fill in cells, the relay has no row once all its cells are deleted.
  const deletedIds = recipeIds.filter((id) => !relay.hasRow('recipes', id));
  const wholeRows = { recipes: Object.fromEntries(deletedIds.map((id) => [id, {}])) };
  const [deleted] = relay.getMergeableCellDiff(wholeRows);
  const [saved] = store.getMergeableCellDiff(wholeRows);
  return mapIds(deleted.recipes?.[0] ?? {}, ([cells], id): Cells | undefined => {
    const [photo, photoTime = ''] = saved.recipes?.[0][id]?.[0].photoUri ?? [];
    // Each cell has its own time, a moment apart: the last one is when the recipe was gone.
    const deletedAt = latestTime(cells);
    return photo !== undefined && photoTime < deletedAt
      ? { photoUri: [undefined, deletedAt] }
      : undefined;
  });
}

/** TinyBase's times are text that sorts in order. */
function latestTime(cells: ById<Stamp<unknown>>): string {
  return Object.values(cells)
    .map((stamp) => stamp?.[1] ?? '')
    .reduce((latest, time) => (time > latest ? time : latest), '');
}

/** Applies nothing at all when there are no changes, so that no listener runs. */
function apply(store: CopyableStore, tables: Changes, values: Values) {
  const changedTables = mapIds(tables, (rows): TableStamp | undefined =>
    Object.keys(rows).length > 0 ? [mapIds(rows, (cells): Stamp<Cells> => [cells])] : undefined,
  );
  if (Object.keys(changedTables).length > 0 || Object.keys(values).length > 0) {
    store.applyMergeableChanges([[changedTables], [values], 1]);
  }
}

function differingValues(from: CopyableStore, to: CopyableStore): Values {
  const [values] = from.getMergeableValueDiff(to.getMergeableValueHashes());
  return mapIds(values, (stamp, valueId) =>
    syncedValueIds.has(valueId) && canCopy(stamp) ? stamp : undefined,
  );
}

/**
 * Copies to the relay what syncs and changed on this device, deletions
 * included. For each value, the newest one stays. Run again, it changes nothing.
 */
export function copyToRelay(store: AppStore, relay: Relay): void {
  apply(
    relay,
    differingCells(store, relay, differingRows(store, relay)),
    differingValues(store, relay),
  );
}

/**
 * Copies to this device what changed in the relay, and nothing that shouldn't
 * have come. For each value, the newest one stays. Run again, it changes nothing.
 */
export function copyFromRelay(relay: Relay, store: AppStore): void {
  const rows = differingRows(relay, store);
  const cells = differingCells(relay, store, rows);
  const photos = photoDeletions(relay, store, Object.keys(rows.recipes ?? {}));
  const recipes = { ...cells.recipes };
  for (const [id, photo] of Object.entries(photos)) {
    recipes[id] = { ...recipes[id], ...photo };
  }
  apply(store, { ...cells, recipes }, differingValues(relay, store));
}
