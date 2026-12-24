import { DatabaseSync } from 'node:sqlite';
import type { RoomStorage } from 'cloudflare:workers';
import { createMergeableStore, type MergeableChanges, type MergeableStore } from 'tinybase';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DAILY_ROWS,
  isReadable,
  MAX_MESSAGE,
  MAX_RECORD,
  MAX_ROOM,
  RoomLimitError,
} from './room-limits';
import { BUCKETS, createRoomRecords } from './room-records';

/** Test only: a Durable Object's storage on in-memory SQLite. Counts the rows written. */
function createTestStorage() {
  const sqlite = new DatabaseSync(':memory:');
  const state = { written: 0, failAfterWrites: Infinity };
  const storage: Pick<RoomStorage, 'sql' | 'transactionSync'> = {
    sql: {
      exec: (query, ...values) => {
        if (query.startsWith('INSERT')) {
          if (state.written >= state.failAfterWrites) throw new Error('Out of space');
          state.written++;
        }
        const rows = sqlite.prepare(query).all(...values);
        return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() };
      },
    },
    transactionSync: (action) => {
      sqlite.exec('BEGIN');
      try {
        const result = action();
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { storage, state, run: (query: string) => sqlite.prepare(query).all() };
}

type TestStorage = ReturnType<typeof createTestStorage>;

function rethrow(error: unknown): void {
  throw error;
}

/** Lets a save that a change started finish. */
async function saved(): Promise<void> {
  // The room plans its save in a microtask, so this timer must start after that one.
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 5));
}

/** Starts a room on this storage. It treats changes as TinyBase's server does: accept, then apply. */
function startRoom({ storage }: TestStorage, onError = rethrow) {
  const store = createMergeableStore();
  const records = createRoomRecords(store, storage, onError);
  records.load();
  function accept([[tables], [values]]: MergeableChanges): void {
    for (const [tableId, [rows]] of Object.entries(tables)) {
      for (const [rowId, [cells]] of Object.entries(rows)) {
        for (const [cellId, [cell]] of Object.entries(cells)) {
          records.accept([tableId, rowId], cellId, cell);
        }
      }
    }
    for (const [id, [value]] of Object.entries(values)) records.accept([], id, value);
  }
  return {
    store,
    receive(changes: MergeableChanges): void {
      accept(changes);
      store.applyMergeableChanges(changes);
    },
    /** Sends everything a device has, and gives it everything the room has. */
    async sync(device: MergeableStore): Promise<void> {
      accept([device.getMergeableTableDiff({})[0], device.getMergeableValueDiff({}), 1]);
      store.merge(device);
      await saved();
    },
  };
}

function addRecipes(store: MergeableStore, count: number, from = 0) {
  store.transaction(() => {
    for (let recipe = from; recipe < from + count; recipe++) {
      store.setRow('recipes', `r${recipe}`, { title: `Receta ${recipe}`, cookMinutes: null });
      for (let position = 0; position < 16; position++) {
        store.setRow('parts', `r${recipe}-${position}`, { recipeId: `r${recipe}`, position });
      }
    }
  });
}

function copyOf(store: MergeableStore): MergeableStore {
  return createMergeableStore().setMergeableContent(store.getMergeableContent());
}

function expectSame(room: MergeableStore, device: MergeableStore) {
  expect(room.getContent()).toEqual(device.getContent());
  expect(room.getMergeableContentHashes()).toEqual(device.getMergeableContentHashes());
}

/** A later moment, so that the next edit gets a newer time. */
const later = () => new Promise((resolve) => setTimeout(resolve, 2));

describe('room records', () => {
  afterEach(() => vi.useRealTimers());

  it('loads the same content and hashes it saved', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    device.setTables({
      recipes: { r1: { title: 'Mole "poblano"', minutes: null, tags: ['cena'], big: { a: 1 } } },
      '': { '': { '': 'ids can be empty' } },
      ['__proto__']: { constructor: { toString: 1 } },
    });
    device.setValues({ theme: 'dark', count: 0 });
    device.setCell('recipes', 'r2', 'title', 'Pozole');
    device.delRow('recipes', 'r2').delValue('count');
    await startRoom(test).sync(device);
    expectSame(startRoom(test).store, device);
  });

  it('keeps a newer time on the same value', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    device.setCell('recipes', 'r1', 'title', 'Mole');
    const old = copyOf(device);
    await startRoom(test).sync(device);
    await later();
    old.setCell('recipes', 'r1', 'title', 'Edición vieja');
    await later();
    device.setCell('recipes', 'r1', 'title', 'Otro').setCell('recipes', 'r1', 'title', 'Mole');
    await startRoom(test).sync(device);

    const again = startRoom(test);
    expectSame(again.store, device);
    await again.sync(old);
    expect(startRoom(test).store.getCell('recipes', 'r1', 'title')).toBe('Mole');
  });

  it('keeps the deletion of a record it never had', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    device.setCell('recipes', 'r1', 'title', 'Mole').setValue('theme', 'dark');
    const old = copyOf(device);
    device.delRow('recipes', 'r1').delValue('theme');
    await startRoom(test).sync(device);

    const again = startRoom(test);
    expectSame(again.store, device);
    await again.sync(old);
    expect(startRoom(test).store.getContent()).toEqual([{}, {}]);
  });

  it('keeps newer times that arrive together with a real change', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    device.setCell('recipes', 'same', 'title', 'Mole').setCell('recipes', 'gone', 'title', 'No');
    const old = copyOf(device);
    const room = startRoom(test);
    device.delRow('recipes', 'gone');
    await room.sync(device);
    await later();
    old.setCell('recipes', 'same', 'title', 'Edición vieja');
    await later();
    device.setCell('recipes', 'same', 'title', '').setCell('recipes', 'same', 'title', 'Mole');
    device.setCell('recipes', 'new', 'title', 'Pozole');
    await room.sync(device);

    const again = startRoom(test);
    expectSame(again.store, device);
    await again.sync(old);
    expect(startRoom(test).store.getTables()).toEqual(device.getTables());
  });

  it('writes nothing on a restart or for what it already has, and one row for an edit', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    addRecipes(device, 100);
    await startRoom(test).sync(device);
    expect(test.state.written).toBe(BUCKETS);

    const again = startRoom(test);
    await saved();
    await again.sync(device);
    expect(test.state.written).toBe(BUCKETS);

    device.setCell('recipes', 'r7', 'title', 'Otra');
    await again.sync(device);
    expect(test.state.written).toBe(BUCKETS + 1);
    expectSame(startRoom(test).store, device);
  });

  it('spreads records over the buckets evenly', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    addRecipes(device, 200);
    await startRoom(test).sync(device);
    const sizes = test
      .run('SELECT length(records) AS size FROM buckets')
      .map(({ size }) => Number(size));
    expect(sizes).toHaveLength(BUCKETS);
    expect(Math.max(...sizes)).toBeLessThan(2 * Math.min(...sizes));
  });

  it('saves all of a change or nothing, and what was not saved can be sent again', async () => {
    const test = createTestStorage();
    const onError = vi.fn();
    const device = createMergeableStore();
    addRecipes(device, 1);
    const before = copyOf(device);
    const room = startRoom(test, onError);
    await room.sync(device);

    test.state.failAfterWrites = test.state.written + 3;
    addRecipes(device, 2);
    await room.sync(device);
    expect(onError).toHaveBeenCalledOnce();

    test.state.failAfterWrites = Infinity;
    const again = startRoom(test);
    expectSame(again.store, before);
    await again.sync(device);
    expectSame(startRoom(test).store, device);
  });

  it('sets an unreadable bucket aside, keeps the others and takes its records again', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    addRecipes(device, 20);
    await startRoom(test).sync(device);
    test.run("UPDATE buckets SET records = 'broken' || records WHERE id IN (3, 5)");

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const again = startRoom(test);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
    expect(again.store.getRowCount('parts')).toBeGreaterThan(200);
    expect(test.run('SELECT id FROM buckets WHERE id < 0')).toHaveLength(2);

    await again.sync(device);
    expectSame(startRoom(test).store, device);
    expect(test.run("SELECT id FROM buckets WHERE records LIKE 'broken%'")).toHaveLength(2);
  });

  it('reports a storage that fails', () => {
    const test = createTestStorage();
    startRoom(test);
    test.run('ALTER TABLE buckets RENAME COLUMN records TO other');
    test.run("INSERT INTO buckets VALUES (0, '{}', '', 0)");
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    startRoom(test);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('room limits', () => {
  afterEach(() => vi.useRealTimers());

  const reasonOf = (action: () => void) => {
    try {
      action();
    } catch (error) {
      return error instanceof RoomLimitError ? error.reason : error;
    }
  };
  /** One cell as a device sends it. The time only has to be newer than the previous one. */
  let time = 0;
  const cell = (rowId: string, value: string | undefined, cellId = 'a'): MergeableChanges => {
    const stamp = `Nxxx${String(++time).padStart(12, '0')}`;
    return [[{ t: [{ [rowId]: [{ [cellId]: [value, stamp] }, ''] }, ''] }, ''], [{}, ''], 1];
  };

  it('reads whole messages up to a length, and no fragments', () => {
    expect(isReadable('\n["id",1,""]')).toBe(true);
    expect(isReadable('S\n["id",1,""]')).toBe(true);
    expect(isReadable(`\n[${'x'.repeat(MAX_MESSAGE - 2)}`)).toBe(true);
    expect(isReadable(`\n[${'x'.repeat(MAX_MESSAGE - 1)}`)).toBe(false);
    expect(isReadable('\nmessage\n0\n2\n["id",1')).toBe(false);
  });

  it('stops at the daily rows, also after a restart, and starts again the next day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 12) });
    const test = createTestStorage();
    startRoom(test);
    test.run(
      `INSERT INTO buckets VALUES (0, '{}', '2026-12-24', ${DAILY_ROWS - 1}), (1, '{}', '2026-12-23', 900)`,
    );
    const room = startRoom(test);
    room.receive(cell('r1', 'fits'));
    await saved();
    expect(reasonOf(() => room.receive(cell('r1', 'no')))).toBe('daily_rows');
    await saved();
    expect(room.store.getCell('t', 'r1', 'a')).toBe('fits');

    const again = startRoom(test);
    const written = test.state.written;
    for (let i = 0; i < 20; i++) {
      expect(reasonOf(() => again.receive(cell('r1', 'no')))).toBe('daily_rows');
    }
    await saved();
    expect(test.state.written).toBe(written);
    expectSame(startRoom(test).store, again.store);

    vi.advanceTimersByTime(12 * 60 * 60_000);
    again.receive(cell('r1', 'tomorrow'));
    await saved();
    expect(startRoom(test).store.getCell('t', 'r1', 'a')).toBe('tomorrow');
  });

  it('counts every message that waits for the same save', () => {
    const test = createTestStorage();
    startRoom(test);
    const day = new Date().toISOString().slice(0, 10);
    test.run(`INSERT INTO buckets VALUES (0, '{}', '${day}', ${DAILY_ROWS - 3})`);
    const room = startRoom(test);
    const reasons = Array.from({ length: 60 }, (_, i) =>
      reasonOf(() => room.receive(cell(`row ${i}`, 'x'))),
    );
    expect(reasons).toContain('daily_rows');
    expect(room.store.getRowCount('t')).toBeGreaterThan(0);
  });

  it('refuses a record that is too large, and applies nothing of that message', async () => {
    const test = createTestStorage();
    const room = startRoom(test);
    const big = createMergeableStore();
    big.setCell('t', 'small', 'a', 'x').setCell('t', 'big', 'a', 'x'.repeat(MAX_RECORD));
    await expect(room.sync(big)).rejects.toThrow(RoomLimitError);
    await saved();
    expect(room.store.getTables()).toEqual({});
    expect(test.state.written).toBe(0);
    // It was only that message: the next one is judged on its own.
    room.receive(cell('small', 'x'));
    await saved();
    expectSame(startRoom(test).store, room.store);
  });

  it('refuses to grow past the cap, but still edits and deletes', async () => {
    const test = createTestStorage();
    const room = startRoom(test);
    const text = 'x'.repeat(MAX_RECORD * 0.23); // text weighs four times its length
    let count = 0;
    while (reasonOf(() => room.receive(cell(`r${count}`, text))) === undefined) {
      count++;
      await saved();
    }
    expect(count * text.length * 4).toBeGreaterThan(MAX_ROOM * 0.9);
    expect(reasonOf(() => room.receive(cell('another', text)))).toBe('too_large');

    // The same after a restart, which has to work out the size again.
    const again = startRoom(test);
    expect(reasonOf(() => again.receive(cell('another', text)))).toBe('too_large');
    again.receive(cell('r0', `${text} and a bit more`));
    again.receive(cell('unknown', undefined));
    await saved();
    again.receive(cell('r0', undefined));
    again.receive(cell('r1', undefined));
    await saved();
    again.receive(cell('another', text));
    await saved();
    expectSame(startRoom(test).store, again.store);
    expect(again.store.getRowCount('t')).toBe(count - 1);
  });
});
