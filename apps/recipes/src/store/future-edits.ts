import { createStore, type Store } from 'tinybase';

import { instantOf, timeJustAfter } from './change-times';
import {
  allCells,
  applyStamped,
  type ById,
  type Changes,
  mapIds,
  type Stamp,
  type StampedStore,
} from './mergeable-stamps';

/**
 * Edits of what was saved while the clock of a device was ahead.
 *
 * TinyBase gives each edit the time of the clock, and refuses one that is older
 * than what it replaces: it throws `tinybase:13`. So once the clock was right
 * again and the app reopened, whatever was saved meanwhile couldn't be ticked,
 * edited or deleted until that time came.
 *
 * Here such an edit gets a time just after that of what it replaces, so it wins
 * on this device, in other tabs and on other devices. Moving the store's whole
 * clock ahead would be simpler, but then everything edited later would be from
 * the future too, and none of it would sync until that time came.
 */

type Scope = 'row' | 'table' | 'tables' | 'values';

/** The methods that write, and what each may change: the first arguments say which row or table. */
const WRITES = [
  ['setCell', 'row'],
  ['setPartialRow', 'row'],
  ['setRow', 'row'],
  ['delCell', 'row'],
  ['delRow', 'row'],
  ['setTable', 'table'],
  ['delTable', 'table'],
  ['setTables', 'tables'],
  ['delTables', 'tables'],
  ['setValue', 'values'],
  ['setPartialValues', 'values'],
  ['setValues', 'values'],
  ['delValue', 'values'],
  ['delValues', 'values'],
] as const satisfies readonly (readonly [keyof Store, Scope])[];

type WriteMethod = (typeof WRITES)[number][0];

type Content = Record<string, string | number | boolean | null>;

interface EditedStore extends StampedStore, Readonly<Record<WriteMethod, unknown>> {
  getSchemaJson(): string;
  getRow(tableId: string, rowId: string): Content;
  getValues(): Content;
}

/** The clock of a store that can take a change from the future, one at a time. */
export type StoreClock = Readonly<{
  /** What the store must use as its clock. */
  getNow: () => number;
  /** The real time, which leaves alone a change that is about to be accepted. */
  now: () => number;
  /** Runs `apply`, whose one change to the store is accepted whatever its times are. */
  acceptFuture: (apply: () => void) => void;
}>;

/**
 * Before it applies a change, TinyBase asks for the time once, to refuse what is
 * too far ahead. Then it asks again, to move its own clock forward to the times
 * of the change unless they are too far ahead. So only the first answer is
 * changed: the change goes in and the store's clock stays right. The tests fail
 * if an update of TinyBase asks in another way.
 */
export function createStoreClock(now: () => number = Date.now): StoreClock {
  let acceptsNext = false;
  return {
    now,
    getNow() {
      const time = acceptsNext ? Infinity : now();
      acceptsNext = false;
      return time;
    },
    acceptFuture(apply) {
      acceptsNext = true;
      try {
        apply();
      } finally {
        acceptsNext = false;
      }
    },
  };
}

/** The clock of each store that `acceptFutureEdits` returned. */
const clocks = new WeakMap<StampedStore, StoreClock>();

/**
 * Applies changes with the times that they bring, also to a store whose clock is far behind them,
 * which would refuse them without a word. Only for times that are the server's, or that the store
 * already has: anything else from the future has to wait (`relay-copy.ts`).
 */
export function applyServerStamped(store: StampedStore, changes: Changes): void {
  const apply = () => applyStamped(store, changes);
  const clock = clocks.get(store);
  if (clock === undefined) {
    apply();
  } else {
    clock.acceptFuture(apply);
  }
}

/** The rows that a write may change, deleted ones included, as `allCells` takes them. */
function rowsToWrite(
  store: EditedStore,
  scope: Exclude<Scope, 'values'>,
  [tableId, rowId]: readonly unknown[],
): ById<Record<string, unknown>> {
  if (scope === 'row') {
    return { [String(tableId)]: { [String(rowId)]: true } };
  }
  const tables =
    scope === 'table' ? [String(tableId)] : Object.keys(store.getMergeableTableHashes());
  // No hash is -1: gets all.
  return store.getMergeableRowHashes(Object.fromEntries(tables.map((id) => [id, -1])));
}

/** What has to change for `before` to be `after`, each thing with a time that wins over its last one. */
function stampChanges<Thing>(
  stamps: ById<Stamp<unknown>>,
  before: ById<Thing>,
  after: ById<Thing>,
  now: number,
): Record<string, Stamp<Thing | undefined>> {
  return mapIds({ ...before, ...after }, (_thing, id): Stamp<Thing | undefined> | undefined => {
    const thing = after[id];
    // A deleted row may come back with default values, which look the same but need a new time.
    const [stamped, time = ''] = stamps[id] ?? [];
    return stamped === thing && before[id] === thing
      ? undefined
      : [thing, timeJustAfter(time, now)];
  });
}

/**
 * The same store, whose writes also work on what has a time from the future.
 * `clock` must be the one that the store was created with. All other writes go
 * straight to TinyBase.
 *
 * One limit: if a transaction fails after such a write, TinyBase can't undo it on
 * screen, only in what is saved. The app checks what it writes before it starts one.
 */
export function acceptFutureEdits<EditedAppStore extends EditedStore>(
  store: EditedAppStore,
  clock: StoreClock,
): EditedAppStore {
  /**
   * A store without time stamps, to find out what TinyBase would make of a write.
   * A new one each time: `setTables` does nothing when it gets no rows, so those of
   * the last write would stay, and go back into the store.
   */
  function createDraft(): Store {
    const [tablesSchema, valuesSchema] = JSON.parse(store.getSchemaJson());
    return createStore().setSchema(tablesSchema, valuesSchema);
  }

  /** True if it did the write, false if there is nothing from the future in its way. */
  function writeOverFuture(method: WriteMethod, scope: Scope, args: readonly unknown[]): boolean {
    const now = clock.now();
    // What was saved in this same instant is an ordinary edit, which TinyBase puts in order.
    // It may still throw `tinybase:13` for what this function itself wrote in this same
    // instant, such as a row of a table that it has just deleted. The app never does that.
    const future = instantOf(now + 1);
    const hasFuture = (stamps: ById<Stamp<unknown>> = {}) =>
      Object.values(stamps).some((stamp) => (stamp?.[1] ?? '') >= future);

    const rows = scope === 'values' ? {} : rowsToWrite(store, scope, args);
    const cells = allCells(store, rows);
    const [values] = scope === 'values' ? store.getMergeableValueDiff({}) : [{}];
    const isInTheWay =
      hasFuture(values) ||
      Object.values(cells).some((table) => Object.values(table ?? {}).some(hasFuture));
    if (!isInTheWay) {
      return false;
    }

    const draft = createDraft();
    const before = mapIds(rows, (table, tableId) =>
      mapIds(table, (_row, rowId) => nonEmpty(store.getRow(tableId, rowId))),
    );
    draft.setTables(before);
    draft.setValues(store.getValues());
    Reflect.apply(draft[method], draft, args);
    const after = scope === 'values' ? {} : draft.getTables();

    const changedCells = mapIds({ ...before, ...after }, (_table, tableId) =>
      mapIds({ ...before[tableId], ...after[tableId] }, (_row, rowId) =>
        nonEmpty(
          stampChanges(
            cells[tableId]?.[rowId] ?? {},
            before[tableId]?.[rowId] ?? {},
            after[tableId]?.[rowId] ?? {},
            now,
          ),
        ),
      ),
    );
    const changedValues =
      scope === 'values' ? stampChanges(values, store.getValues(), draft.getValues(), now) : {};
    clock.acceptFuture(() => applyStamped(store, changedCells, changedValues));
    return true;
  }

  const guarded: EditedAppStore = { ...store };
  for (const [method, scope] of WRITES) {
    const write = store[method];
    if (typeof write !== 'function') {
      throw new Error(`The store has no ${method}`);
    }
    Object.assign(guarded, {
      [method]: (...args: unknown[]) => {
        if (!writeOverFuture(method, scope, args)) {
          Reflect.apply(write, store, args);
        }
        return guarded;
      },
    });
  }
  clocks.set(guarded, clock);
  return guarded;
}

const nonEmpty = <Things extends object>(things: Things): Things | undefined =>
  Object.keys(things).length > 0 ? things : undefined;
