import { acceptedFrom, firstTooFarAhead } from './change-times';
import type { AppSchemas, AppStore } from './create-store';
import {
  allCells,
  applyStamped,
  type ById,
  type Changes,
  mapIds,
  type RowHashes,
  type Stamp,
  type StampedStore,
  type Values,
} from './mergeable-stamps';
import { assertCanUpload, type Relay } from './relay';
import { finishRevived } from './revived-rows';

/**
 * What syncs between devices, and the copy that keeps everything else at home
 * (decision 0028).
 *
 * The saved store never connects to a server. A second store does, the relay:
 * it is only in memory, is never saved, and holds nothing but what syncs.
 * `copyToRelay` runs after a change on the device, and `copyFromRelay` after a
 * change from the server; `copyPartToRelay` sends a lot in several messages.
 * Every value keeps its original time stamp. Both stores need `checkDeletions`
 * after a change from elsewhere: a recipe deleted there still has its photo here.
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
export function cellSyncs(tableId: string, cellId: string): boolean {
  const choice = tableChoices.get(tableId) ?? false;
  return typeof choice === 'boolean' ? choice : choice.has(cellId);
}

/**
 * How TinyBase starts the text it keeps for an object or array. No cell of this
 * app holds one, and a single one would make TinyBase refuse the whole copy.
 */
const OBJECT_MARK = '\uFFFD';

export type CopyResult = Readonly<{
  /**
   * Set if something was left out because its time is too far ahead, which means
   * that a clock is wrong: copy again from this moment on (ms) and the first of
   * it goes through. It stays where it is until then.
   */
  heldUntil: number | undefined;
}>;

/** Chooses what one copy takes, and remembers what it leaves for later. */
export type CopyFilter = Readonly<{
  /** Whether to copy this over what the other store has, set at `otherTime`. */
  takes: (stamp: Stamp<unknown>, otherTime: string | undefined) => boolean;
  result: () => CopyResult;
}>;

/** `now` is the clock of whoever gets the copy. */
export function createCopyFilter(now: number): CopyFilter {
  const tooFarAhead = firstTooFarAhead(now);
  let firstHeld: string | undefined;
  return {
    takes([thing, time], otherTime = '') {
      // Values with no time are defaults from the schema, and each device has its own.
      if (!time || time <= otherTime) {
        return false;
      }
      if (typeof thing === 'string' && thing.startsWith(OBJECT_MARK)) {
        return false;
      }
      // TinyBase would skip these too, but still change the hash of the store on
      // every copy, and the exchange with the server would never end.
      if (time >= tooFarAhead) {
        firstHeld = firstHeld !== undefined && firstHeld < time ? firstHeld : time;
        return false;
      }
      return true;
    },
    result: () => ({ heldUntil: firstHeld === undefined ? undefined : acceptedFrom(firstHeld) }),
  };
}

/** For each synced table that isn't the same in both stores, the hashes in `from` of its changed rows. */
export function differingRows(from: StampedStore, to: StampedStore): RowHashes {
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

/** The cells of those rows that sync and are newer than in `to`. Rows with none are left out. */
export function newerCells(
  from: StampedStore,
  to: StampedStore,
  rows: ById<Record<string, unknown>>,
  filter: CopyFilter,
): Changes {
  const others = allCells(to, rows);
  return mapIds(allCells(from, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells, rowId) => {
      const otherCells = others[tableId]?.[rowId];
      const newer = mapIds(cells, (stamp, cellId) =>
        cellSyncs(tableId, cellId) && filter.takes(stamp, otherCells?.[cellId]?.[1])
          ? stamp
          : undefined,
      );
      return Object.keys(newer).length > 0 ? newer : undefined;
    }),
  );
}

export function newerValues(from: StampedStore, to: StampedStore, filter: CopyFilter): Values {
  const [others] = to.getMergeableValueDiff({});
  const [values] = from.getMergeableValueDiff(to.getMergeableValueHashes());
  return mapIds(values, (stamp, valueId) =>
    syncedValueIds.has(valueId) && filter.takes(stamp, others[valueId]?.[1]) ? stamp : undefined,
  );
}

/**
 * Copies to the relay what syncs and changed on this device, deletions
 * included. For each value, the newest one stays. Run again, it changes nothing.
 * `now` is the server's time, as well as it is known: the room refuses what is
 * too far ahead of its own clock, not of this device's.
 */
export function copyToRelay(store: AppStore, relay: Relay, now = Date.now()): CopyResult {
  assertCanUpload(relay);
  const filter = createCopyFilter(now);
  applyStamped(
    relay,
    newerCells(store, relay, differingRows(store, relay), filter),
    newerValues(store, relay, filter),
  );
  return filter.result();
}

/**
 * Copies to this device what changed in the relay, and nothing that shouldn't
 * have come. For each value, the newest one stays. Run again, it changes nothing.
 * `now` is the time of the saved store's own clock, which is this device's.
 */
export function copyFromRelay(relay: Relay, store: AppStore, now = Date.now()): CopyResult {
  const filter = createCopyFilter(now);
  const cells = newerCells(relay, store, differingRows(relay, store), filter);
  applyStamped(store, cells, newerValues(relay, store, filter));
  applyStamped(store, finishRevived(store, cells));
  return filter.result();
}
