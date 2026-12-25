import { acceptedFrom, firstTooFarAhead, timeJustAfter } from './change-times';
import type { AppStore } from './create-store';
import { hasMarker, recipeOfRow } from './deletion-rule';
import {
  allCells,
  applyStamped,
  type ById,
  type Cells,
  type Changes,
  hasChanges,
  mapIds,
  type RowHashes,
  type Stamp,
  type StampedStore,
  type Values,
} from './mergeable-stamps';
import { assertCanUpload, type Relay } from './relay';
import { cellSyncs, MOCK_ID_PREFIX, tableSyncs, valueSyncs } from './synced-data';

/**
 * The copy between the saved store and the relay (decision 0028).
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

/** Tells which times one copy takes, and remembers what it leaves for later. */
export type CopyClock = Readonly<{
  isTooFarAhead: (time: string) => boolean;
  /** Notes that something has to wait until this time is accepted. */
  hold: (time: string) => void;
  result: () => CopyResult;
}>;

/** `now` is the clock of whoever gets the copy. */
export function createCopyClock(now: number): CopyClock {
  const tooFarAhead = firstTooFarAhead(now);
  let firstHeld: string | undefined;
  return {
    isTooFarAhead: (time) => time >= tooFarAhead,
    hold(time) {
      firstHeld = firstHeld !== undefined && firstHeld < time ? firstHeld : time;
    },
    result: () => ({ heldUntil: firstHeld === undefined ? undefined : acceptedFrom(firstHeld) }),
  };
}

/** Whether this would replace what the other store has, set at `otherTime`. */
function isNewer([thing, time]: Stamp<unknown>, otherTime = ''): boolean {
  // Values with no time are defaults from the schema, and each device has its own.
  return (
    time !== undefined &&
    time > otherTime &&
    !(typeof thing === 'string' && thing.startsWith(OBJECT_MARK))
  );
}

/** For each synced table that isn't the same in both stores, the hashes in `from` of its changed rows. */
export function differingRows(from: StampedStore, to: StampedStore): RowHashes {
  const otherTables = to.getMergeableTableHashes();
  const rows = from.getMergeableRowHashes(
    mapIds(from.getMergeableTableHashes(), (_hash, tableId) =>
      tableSyncs(tableId) ? (otherTables[tableId] ?? 0) : undefined,
    ),
  );
  const otherRows = to.getMergeableRowHashes(mapIds(rows, () => -1)); // No hash is -1: gets all.
  return mapIds(rows, (hashes, tableId) =>
    mapIds(hashes, (hash, rowId) =>
      rowId.startsWith(MOCK_ID_PREFIX) || hash === otherRows[tableId]?.[rowId] ? undefined : hash,
    ),
  );
}

/**
 * The cells of those rows that sync and are newer than in `to`. Rows with none
 * are left out.
 *
 * TinyBase would skip changes from too far ahead too, but still change the hash
 * of the store on every copy, and the exchange with the server would never end.
 * So they are left out here. A row that `to` doesn't have yet waits whole, and a
 * new recipe waits for all of its rows: nobody should see one without its title
 * or an ingredient without its name.
 */
export function newerCells(
  from: StampedStore,
  to: StampedStore,
  rows: ById<Record<string, unknown>>,
  clock: CopyClock,
): Changes {
  const others = allCells(to, rows);
  /** Recipes with something held, and when the last of it can go. */
  const waitingRecipes = new Map<string, string>();

  const changes = mapIds(allCells(from, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells, rowId) => {
      const otherCells = others[tableId]?.[rowId];
      const heldTimes: string[] = [];
      const newer = mapIds(cells, (stamp, cellId) => {
        if (!cellSyncs(tableId, cellId) || !isNewer(stamp, otherCells?.[cellId]?.[1])) {
          return undefined;
        }
        const [, time = ''] = stamp;
        if (clock.isTooFarAhead(time)) {
          heldTimes.push(time);
          return undefined;
        }
        return stamp;
      });
      if (heldTimes.length > 0) {
        const last = heldTimes.reduce(latest);
        const recipeId = recipeOfRow(tableId, rowId, from.getCell(tableId, rowId, 'recipeId'));
        if (recipeId !== undefined) {
          waitingRecipes.set(recipeId, latest(last, waitingRecipes.get(recipeId) ?? ''));
        }
        if (hasMarker(to, tableId, rowId)) {
          heldTimes.forEach(clock.hold);
        } else {
          if (tableId !== 'recipes') {
            clock.hold(last);
          }
          return undefined;
        }
      }
      return Object.keys(newer).length > 0 ? newer : undefined;
    }),
  );
  const newRecipes = [...waitingRecipes].filter(([id]) => !hasMarker(to, 'recipes', id));
  newRecipes.forEach(([, last]) => clock.hold(last));
  const waiting = new Set(newRecipes.map(([id]) => id));
  return {
    ...changes,
    recipes: mapIds(changes.recipes ?? {}, (cells, id) => (waiting.has(id) ? undefined : cells)),
  };
}

const latest = (one: string, other: string) => (one > other ? one : other);

export function newerValues(from: StampedStore, to: StampedStore, clock: CopyClock): Values {
  const [others] = to.getMergeableValueDiff({});
  const [values] = from.getMergeableValueDiff(to.getMergeableValueHashes());
  return mapIds(values, (stamp, valueId) => {
    if (!valueSyncs(valueId) || !isNewer(stamp, others[valueId]?.[1])) {
      return undefined;
    }
    const [, time = ''] = stamp;
    if (clock.isTooFarAhead(time)) {
      clock.hold(time);
      return undefined;
    }
    return stamp;
  });
}

/**
 * Finishes bringing back deleted rows, which only happens to sample recipes (see
 * `first-sync.ts`). The relay doesn't have the cells that never sync, such as
 * the link to a photo, so those are still deleted here. TinyBase can't load such
 * a mix: it takes a deleted cell that has a default for the deletion of the whole
 * row, and the cells it had already read show empty. So this gives them the value
 * they show, which is their default. Any other deleted cell means that the row is
 * deleted too, and is left for `checkDeletions`.
 */
function finishReturned(store: AppStore, copied: Changes): Changes {
  const recipes = mapIds(copied.recipes ?? {}, (_cells, id) =>
    hasMarker(store, 'recipes', id) ? true : undefined,
  );
  return mapIds(allCells(store, { recipes }), (rows) =>
    mapIds(rows, (cells) => {
      const [value, time] = cells.photoUri ?? [];
      const returned: Cells = { photoUri: ['', timeJustAfter(time ?? '')] };
      return value === undefined && time ? returned : undefined;
    }),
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
  const clock = createCopyClock(now);
  applyStamped(
    relay,
    newerCells(store, relay, differingRows(store, relay), clock),
    newerValues(store, relay, clock),
  );
  return clock.result();
}

/**
 * Copies to this device what changed in the relay, and nothing that shouldn't
 * have come. For each value, the newest one stays. Run again, it changes nothing.
 * `now` is the time of the saved store's own clock, which is this device's.
 */
export function copyFromRelay(relay: Relay, store: AppStore, now = Date.now()): CopyResult {
  const clock = createCopyClock(now);
  const cells = newerCells(relay, store, differingRows(relay, store), clock);
  const values = newerValues(relay, store, clock);
  if (hasChanges(cells, values)) {
    // One transaction, so that no save falls in between.
    store.transaction(() => {
      applyStamped(store, cells, values);
      applyStamped(store, finishReturned(store, cells));
    });
  }
  return clock.result();
}
