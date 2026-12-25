import { createMergeableStore } from 'tinybase';

import type { AppSchemas, AppStore } from './create-store';
import {
  applyStamped,
  type Changes,
  mapIds,
  type RowHashes,
  type Stamp,
  type StampedStore,
  type Values,
} from './mergeable-stamps';

/**
 * What syncs between devices, and the copy that keeps everything else at home
 * (decision 0028).
 *
 * The saved store never connects to a server. A second store does, the relay:
 * it is only in memory, is never saved, and holds nothing but what syncs.
 * `copyToRelay` runs after a change on the device, and `copyFromRelay` after a
 * change from the server. Every value keeps its original time stamp. Both stores
 * need `checkDeletions` after a change from elsewhere: a recipe deleted there
 * still has its photo here.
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

/** For each synced table that isn't the same in both stores, the hashes in `from` of its changed rows. */
function differingRows(from: StampedStore, to: StampedStore): RowHashes {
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
function differingCells(from: StampedStore, to: StampedStore, rows: RowHashes): Changes {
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

function differingValues(from: StampedStore, to: StampedStore): Values {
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
  applyStamped(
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
  applyStamped(
    store,
    differingCells(relay, store, differingRows(relay, store)),
    differingValues(relay, store),
  );
}
