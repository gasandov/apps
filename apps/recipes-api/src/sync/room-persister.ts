import type { RoomStorage } from 'cloudflare:workers';
import type {
  CellOrUndefined,
  MergeableChanges,
  MergeableContent,
  MergeableStore,
  RowStamp,
  TableStamp,
} from 'tinybase';
import { createCustomPersister, type Persists } from 'tinybase/persisters';

/**
 * Cloudflare bills the rows read and written, not their size, and the free plan shares one daily
 * limit between all rooms. One recipe is about 17 records, so records share a fixed number of SQL
 * rows. A row may hold 8 MB; 500 full recipes take about 50 KB in each.
 */
export const BUCKETS = 64;

/** The cells of a record as `[time, value]`, or `[time]` for a deleted one. */
type Cells = Readonly<Record<string, readonly [time: string, value?: CellOrUndefined]>>;
/** Records by key. */
type Bucket = Readonly<Record<string, Cells>>;

/** What TinyBase puts around everything it keeps: `[thing, time]`, and sometimes a hash. */
type Stamped<Thing> = readonly [thing: Thing, time?: string, hash?: number];
type StampedCells = Readonly<Record<string, Stamped<CellOrUndefined>>>;
type StampedTables = Readonly<
  Record<string, Stamped<Readonly<Record<string, Stamped<StampedCells>>>>>
>;

/** The key of the store's values, which are kept together as one more record. */
const VALUES_KEY = '[]';

/** The bucket of a record: FNV-1a, a short hash that spreads similar keys evenly. */
function bucketOf(key: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index++) {
    hash = Math.imul(hash ^ key.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0) % BUCKETS;
}

function toCells(stamps: StampedCells): Cells {
  return Object.fromEntries(
    Object.entries(stamps).map(([id, [value, time = '']]) => [
      id,
      value === undefined ? [time] : [time, value],
    ]),
  );
}

function toStamps(cells: Cells): Record<string, [CellOrUndefined, string]> {
  return Object.fromEntries(
    Object.entries(cells).map(([id, [time, value]]) => [id, [value, time]]),
  );
}

/** Everything in a save as records by key: whole tables, or only what changed in them. */
function toRecords(tables: StampedTables, values: StampedCells): Map<string, Cells> {
  const records = new Map<string, Cells>();
  for (const [tableId, [rows]] of Object.entries(tables)) {
    for (const [rowId, [cells]] of Object.entries(rows)) {
      records.set(JSON.stringify([tableId, rowId]), toCells(cells));
    }
  }
  if (Object.keys(values).length > 0) records.set(VALUES_KEY, toCells(values));
  return records;
}

function parseBucket(text: string | undefined): Bucket {
  return text === undefined ? {} : JSON.parse(text);
}

/**
 * Keeps a room's store in the Durable Object's SQLite storage. TinyBase's own persister rewrites
 * everything each time the room wakes up, and can lose a record if a write fails halfway.
 *
 * - A save compares with what is stored and writes only the buckets that differ, all or none.
 * - Hashes are not stored: TinyBase works them out from the cells on load, so they can't claim
 *   there is a record that was never written.
 * - `onError` gets every failed load or save. By then the store has changes the storage lacks, so
 *   the room must restart: it loads what is stored and the devices send the rest again.
 */
export function createRoomPersister(
  store: MergeableStore,
  storage: Pick<RoomStorage, 'sql' | 'transactionSync'>,
  onError: (error: unknown) => void,
) {
  storage.sql.exec(
    'CREATE TABLE IF NOT EXISTS buckets (id INTEGER PRIMARY KEY, records TEXT NOT NULL)',
  );

  function load(): MergeableChanges {
    const tables = new Map<string, Map<string, RowStamp>>();
    let values: ReturnType<typeof toStamps> = {};
    for (const row of storage.sql.exec('SELECT records FROM buckets').toArray()) {
      for (const [key, cells] of Object.entries(parseBucket(String(row.records)))) {
        const [tableId, rowId]: string[] = JSON.parse(key);
        if (tableId === undefined || rowId === undefined) {
          values = toStamps(cells);
        } else {
          const rows = tables.get(tableId) ?? new Map();
          tables.set(tableId, rows.set(rowId, [toStamps(cells), '']));
        }
      }
    }
    const content = Object.fromEntries(
      Array.from(tables, ([tableId, rows]): [string, TableStamp] => [
        tableId,
        [Object.fromEntries(rows), ''],
      ]),
    );
    return [[content, ''], [values, ''], 1];
  }

  function save(records: ReadonlyMap<string, Cells>): void {
    const changed = new Map<number, [string, Cells][]>();
    for (const record of records) {
      const id = bucketOf(record[0]);
      const entries = changed.get(id);
      if (entries) entries.push(record);
      else changed.set(id, [record]);
    }
    storage.transactionSync(() => {
      for (const [id, entries] of changed) {
        const [row] = storage.sql.exec('SELECT records FROM buckets WHERE id = ?', id).toArray();
        const before = row ? String(row.records) : undefined;
        const bucket = parseBucket(before);
        const merged = entries.map(([key, cells]) => [key, { ...bucket[key], ...cells }]);
        const after = JSON.stringify({ ...bucket, ...Object.fromEntries(merged) });
        if (after !== before) {
          storage.sql.exec(
            `INSERT INTO buckets (id, records) VALUES (?, ?)
             ON CONFLICT (id) DO UPDATE SET records = excluded.records`,
            id,
            after,
          );
        }
      }
    });
  }

  return createCustomPersister<undefined, Persists.MergeableStoreOnly>(
    store,
    // TinyBase takes changes here as well as content, and works out the hashes only for changes. Its
    // types don't say so, hence the assertion; the tests would notice if that stopped working.
    async () => load() as unknown as MergeableContent,
    async (getContent, changes) => {
      const [[tables], [values]] = changes ?? getContent();
      save(toRecords(tables, values));
    },
    // Nothing but the room changes its storage, so there is nothing to listen for.
    () => undefined,
    () => {},
    onError,
    2, // Persists.MergeableStoreOnly, a const enum that can't be read at run time
  );
}
