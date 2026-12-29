import type { RoomStorage } from 'cloudflare:workers';
import type { CellOrUndefined, MergeableStore, RowStamp, TableStamp } from 'tinybase';
import {
  bytesOf,
  fits,
  MAX_STORED,
  RoomLimitError,
  weighCell,
  weighKey,
  weighRecord,
  type Cells,
} from './room-limits';
import { isReserved, MARK } from './stored-values';
import type { WriteBudget } from './write-budget';

/**
 * Cloudflare bills the rows read and written, not their size, and the free plan shares one daily
 * limit between all rooms. One recipe is about 17 records, so records share a few SQL rows.
 */
export const BUCKETS = 16;

/** Records by key. */
type Bucket = Readonly<Record<string, Cells>>;

export type SavedRecord = readonly [key: string, cells: Cells];

/** Where a record is in the store. No address: the store's values, kept together as one record. */
type Address = readonly [tableId: string, rowId: string] | readonly [];

/** The record that a message is changing right now, with the weight of each of its cells. */
interface Current {
  readonly key: string;
  readonly bucket: number;
  readonly cells: Map<string, number>;
  weight: number;
}

/** A record to save if its times are no longer the ones it had before. */
interface Touched {
  readonly address: Address;
  readonly times: string;
}

/** What one message from a device adds. It counts only if all of it is accepted. */
interface Batch {
  readonly records: Map<string, Touched>;
  readonly growth: Map<number, number>;
  total: number;
  /** TinyBase goes through a message record by record, so one is enough. */
  current?: Current;
}

/** The bucket of a record: FNV-1a, a short hash that spreads similar keys evenly. */
function bucketOf(key: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index++) {
    hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0) % BUCKETS;
}

function decode(value: CellOrUndefined): CellOrUndefined {
  return typeof value === 'string' && value.startsWith(MARK)
    ? JSON.parse(value.slice(MARK.length))
    : value;
}

function toCells(stamps: Readonly<Record<string, readonly [CellOrUndefined, string?]>>): Cells {
  return Object.fromEntries(
    Object.entries(stamps).map(([id, [value, time = '']]) => [
      id,
      value === undefined ? [time] : [time, decode(value)],
    ]),
  );
}

function toStamps(cells: Cells): Record<string, [CellOrUndefined, string]> {
  return Object.fromEntries(
    Object.entries(cells).map(([id, [time, value]]) => [id, [value, time]]),
  );
}

function readRecord(store: MergeableStore, [tableId, rowId]: Address): Cells {
  if (tableId === undefined || rowId === undefined) {
    return toCells(store.getMergeableValueDiff({})[0]);
  }
  const [tables] = store.getMergeableCellDiff({ [tableId]: { [rowId]: {} } });
  return toCells(tables[tableId]?.[0][rowId]?.[0] ?? {});
}

function toAddress(key: string): Address {
  const [tableId, rowId]: string[] = JSON.parse(key);
  return tableId === undefined || rowId === undefined ? [] : [tableId, rowId];
}

/** Whether a record was deleted with all that it had: each cell that is left is the mark of one. */
export const isAllDeleted = (cells: Cells): boolean => {
  const stamps = Object.values(cells);
  return stamps.length > 0 && stamps.every((stamp) => stamp.length === 1 && stamp[0] !== '');
};

/** Changes whenever a cell does: TinyBase takes a new value only with a newer time. */
const timesOf = (cells: Cells) =>
  JSON.stringify(Object.entries(cells).map(([id, [time]]) => [id, time]));

/** The newest of each cell, so that a record the store lacks can't erase one that is stored. */
function mergeCells(stored: Cells, current: Cells): Cells {
  const newer = Object.entries(current).filter(([id, [time]]) => {
    const [storedTime] = Object.hasOwn(stored, id) ? (stored[id] ?? []) : [];
    return storedTime === undefined || time > storedTime;
  });
  return newer.length === 0 ? stored : Object.fromEntries([...Object.entries(stored), ...newer]);
}

function applyBucket(store: MergeableStore, bucket: Bucket): void {
  const tables = new Map<string, Map<string, RowStamp>>();
  let values: ReturnType<typeof toStamps> = {};
  for (const [key, cells] of Object.entries(bucket)) {
    const [tableId, rowId] = toAddress(key);
    if (tableId === undefined || rowId === undefined) {
      values = toStamps(cells);
    } else {
      const rows = tables.get(tableId) ?? new Map();
      tables.set(tableId, rows.set(rowId, [toStamps(cells), '']));
    }
  }
  const content = Object.fromEntries(
    Array.from(tables, ([tableId, rows]): [string, TableStamp] => [
      tableId,
      [Object.fromEntries(rows), ''],
    ]),
  );
  store.applyMergeableChanges([[content, ''], [values, ''], 1]);
}

/** TinyBase ignores all of a change, without a word, if it does not like one value in it. */
function isInStore(store: MergeableStore, bucket: Bucket): boolean {
  return Object.entries(bucket).every(([key, cells]) => {
    const loaded = readRecord(store, toAddress(key));
    return Object.keys(cells).every((id) => Object.hasOwn(loaded, id));
  });
}

function total(sizes: ReadonlyMap<unknown, number>): number {
  return Array.from(sizes.values()).reduce((sum, size) => sum + size, 0);
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Keeps a room's store in the Durable Object's SQLite storage, and decides which changes fit.
 * TinyBase's own persister rewrites everything each time the room wakes up, and saves only values
 * that changed: it forgets a newer time on the same value, so an older edit could win later.
 *
 * - `accept` must see every cell a device sends, before the store does. It remembers which records
 *   to save, and throws a `RoomLimitError` if the change would not fit.
 * - They are saved as soon as the current message is done, all or none, and only if they changed.
 * - Hashes are not stored: TinyBase works them out from the cells on load, so they can't claim
 *   there is a record that was never written.
 * - `onError` gets every failed load or save. By then the store may have changes the storage lacks,
 *   so the room must restart: it loads what is stored and the devices send the rest again.
 * - `onSaved` gets the records that a save changed, once they are stored.
 */
export function createRoomRecords(
  store: MergeableStore,
  storage: Pick<RoomStorage, 'sql' | 'transactionSync'>,
  budget: Pick<WriteBudget, 'spend' | 'refusal'>,
  onError: (error: unknown) => void,
  onSaved: (records: readonly SavedRecord[]) => void = () => {},
) {
  // Each bucket counts its own writes of the day, so the budget outlives a restart at no extra cost.
  storage.sql.exec(
    `CREATE TABLE IF NOT EXISTS buckets (
       id INTEGER PRIMARY KEY, records TEXT NOT NULL, day TEXT NOT NULL, writes INTEGER NOT NULL
     )`,
  );

  const weights = new Map<number, number>();
  let roomWeight = 0;

  let batch: Batch | undefined;
  const unsaved = new Map<string, Touched>();
  const unsavedGrowth = new Map<number, number>();
  let unsavedTotal = 0;
  let saving: ReturnType<typeof setTimeout> | undefined;
  let isClosed = false;
  /** Whether the store has something that could not be stored, and never will be. */
  let isAhead = false;

  function load(): void {
    const unreadable: number[] = [];
    // One at a time: all of them at once would need several times the memory of the store.
    for (const row of storage.sql.exec('SELECT * FROM buckets WHERE id >= 0')) {
      const id = Number(row.id);
      if (row.day === today()) budget.spend(Number(row.writes));
      try {
        const bucket: Bucket = JSON.parse(String(row.records));
        applyBucket(store, bucket);
        if (!isInStore(store, bucket)) throw new Error('TinyBase refused it');
        weights.set(
          id,
          Object.entries(bucket).reduce((sum, [key, cells]) => sum + weighRecord(key, cells), 0),
        );
      } catch {
        unreadable.push(id);
      }
    }
    roomWeight = total(weights);
    for (const id of unreadable) {
      // Kept under a negative ID for a person to look at. The devices send its records again.
      console.error(`Bucket ${id} is unreadable, setting it aside`);
      storage.sql.exec(
        'UPDATE buckets SET id = (SELECT min(0, min(id)) - 1 FROM buckets) WHERE id = ?',
        id,
      );
      budget.spend(1);
    }
  }

  function save(): void {
    saving = undefined;
    const changed = new Map<number, [key: string, cells: Cells][]>();
    for (const [key, { address, times }] of unsaved) {
      const cells = readRecord(store, address);
      // Nothing new in it: a device may send the same again and again, and reading rows costs too.
      if (timesOf(cells) === times) continue;
      const id = bucketOf(key);
      const records = changed.get(id) ?? [];
      changed.set(id, records);
      records.push([key, cells]);
    }
    unsaved.clear();
    unsavedGrowth.clear();
    unsavedTotal = 0;

    const growth = storage.transactionSync(() => Array.from(changed, saveBucket));
    for (const [id, added] of growth) {
      if (added === undefined) continue;
      weights.set(id, (weights.get(id) ?? 0) + added);
      roomWeight += added;
      budget.spend(1);
    }
    onSaved([...changed.values()].flat());
  }

  /** Writes one bucket if it changed, and returns how much heavier it is now. */
  function saveBucket([id, records]: [number, [string, Cells][]]): [number, number | undefined] {
    const [row] = storage.sql.exec('SELECT records FROM buckets WHERE id = ?', id).toArray();
    const before = row ? String(row.records) : '{}';
    const old: Bucket = JSON.parse(before);
    const stored = (key: string) => (Object.hasOwn(old, key) ? old[key] : undefined);
    const merged = records.map(([key, cells]): [string, Cells] => [
      key,
      mergeCells(stored(key) ?? {}, cells),
    ]);
    const after = JSON.stringify({ ...old, ...Object.fromEntries(merged) });
    if (after === before) return [id, undefined];
    if (bytesOf(after) > MAX_STORED) {
      // Restarting would not help: the devices would send the same again.
      console.error(`Bucket ${id} is too large to store, keeping what it had`);
      isAhead = true;
      return [id, undefined];
    }
    storage.sql.exec(
      `INSERT INTO buckets (id, records, day, writes) VALUES (?, ?, ?, 1)
       ON CONFLICT (id) DO UPDATE SET records = excluded.records, day = excluded.day,
         writes = CASE WHEN day = excluded.day THEN writes + 1 ELSE 1 END`,
      id,
      after,
      today(),
    );
    const added = merged.map(([key, cells]) => {
      const previous = stored(key);
      return weighRecord(key, cells) - (previous ? weighRecord(key, previous) : 0);
    });
    return [id, added.reduce((sum, weight) => sum + weight, 0)];
  }

  /**
   * TinyBase asks about every cell of a message in one go, and applies them in the microtasks that
   * follow. So a batch ends with the first microtask, and a timer finds everything applied.
   */
  function startBatch(): Batch {
    const started: Batch = { records: new Map(), growth: new Map(), total: 0 };
    queueMicrotask(() => {
      if (batch !== started) return;
      batch = undefined;
      for (const [id, added] of started.growth) {
        unsavedGrowth.set(id, (unsavedGrowth.get(id) ?? 0) + added);
      }
      unsavedTotal += started.total;
      saveSoon(started);
    });
    return started;
  }

  function saveSoon({ records }: Batch): void {
    if (isClosed) return;
    for (const [key, record] of records) {
      // The first times count: the store may have changed since, and nothing was saved yet.
      if (!unsaved.has(key)) unsaved.set(key, record);
    }
    saving ??= setTimeout(() => {
      try {
        save();
      } catch (error) {
        onError(error);
      }
    });
  }

  function startRecord(changes: Batch, key: string, address: Address): Current {
    const record = readRecord(store, address);
    const cells = Object.entries(record);
    const current: Current = {
      key,
      bucket: bucketOf(key),
      cells: new Map(cells.map(([id, [, value]]) => [id, weighCell(id, value)])),
      weight: 0,
    };
    current.weight = weighKey(key) + total(current.cells);
    if (!changes.records.has(key)) changes.records.set(key, { address, times: timesOf(record) });
    changes.current = current;
    grow(changes, current.bucket, cells.length > 0 ? 0 : current.weight);
    // Every bucket touched is one row, unless nothing in it turns out to be new.
    const buckets = new Set([...unsavedGrowth.keys(), ...changes.growth.keys()]);
    const refusal = budget.refusal(buckets.size);
    if (refusal) throw new RoomLimitError(refusal);
    return current;
  }

  function grow(changes: Batch, bucket: number, added: number): void {
    changes.growth.set(bucket, (changes.growth.get(bucket) ?? 0) + added);
    changes.total += added;
  }

  function check(address: Address, cellId: string, value: CellOrUndefined): void {
    if (isReserved(value)) throw new RoomLimitError('invalid');
    const changes = (batch ??= startBatch());
    const key = JSON.stringify(address);
    const record =
      changes.current?.key === key ? changes.current : startRecord(changes, key, address);
    const before = record.cells.get(cellId);
    const weight = weighCell(cellId, value);
    const added = weight - (before ?? 0);
    record.cells.set(cellId, weight);
    record.weight += added;
    grow(changes, record.bucket, added);
    if (added <= 0) return;
    const bucketWeight = [weights, unsavedGrowth, changes.growth].reduce(
      (sum, sizes) => sum + (sizes.get(record.bucket) ?? 0),
      0,
    );
    const sizes = {
      record: record.weight,
      bucket: bucketWeight,
      room: roomWeight + unsavedTotal + changes.total,
    };
    if (!fits(sizes, before !== undefined || value === undefined)) {
      throw new RoomLimitError('too_large');
    }
  }

  function accept(address: Address, cellId: string, value: CellOrUndefined): void {
    try {
      check(address, cellId, value);
    } catch (error) {
      // Nothing of a refused message is applied, so it does not count. But the batch may also hold
      // earlier ones, which are: TinyBase can send several together. Saving sorts them out.
      if (batch) saveSoon(batch);
      batch = undefined;
      throw error;
    }
  }

  /** Saves nothing more, not even what was waiting: the space is being deleted. */
  function close(): void {
    isClosed = true;
    clearTimeout(saving);
  }

  /** Whether nothing that a device sent waits to be stored. */
  const isSaved = () => batch === undefined && unsaved.size === 0;

  /**
   * Goes through all that is stored, one bucket at a time. Returns false if that isn't all that the room
   * has or had: then nobody may conclude anything from what is missing, nor from the rest.
   */
  function readStored(read: (key: string, cells: Cells) => void): boolean {
    if (isClosed || isAhead || !isSaved()) return false;
    const [aside] = storage.sql.exec('SELECT id FROM buckets WHERE id < 0 LIMIT 1').toArray();
    if (aside !== undefined) return false;
    try {
      for (const row of storage.sql.exec('SELECT records FROM buckets')) {
        const bucket: Bucket = JSON.parse(String(row.records));
        Object.entries(bucket).forEach(([key, cells]) => read(key, cells));
      }
      return true;
    } catch {
      return false;
    }
  }

  return { load, accept, close, isSaved, readStored };
}

export type RoomRecords = ReturnType<typeof createRoomRecords>;
