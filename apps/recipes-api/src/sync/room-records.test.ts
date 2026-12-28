import {
  createMergeableStore,
  type CellOrUndefined,
  type MergeableChanges,
  type MergeableStore,
} from 'tinybase';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DAILY_ROWS,
  isReadable,
  MAX_MESSAGE,
  MAX_NESTED,
  MAX_RECORD,
  MAX_ROOM,
  MAX_BUCKET,
  RoomLimitError,
} from './room-limits';
import { BUCKETS, createRoomRecords } from './room-records';
import { MARK } from './stored-values';
import { createTestStorage, type TestStorage } from './test-storage';

function rethrow(error: unknown): void {
  throw error;
}

/** Lets a save that a change started finish. */
async function saved(): Promise<void> {
  // The room plans its save in a microtask, so this timer must start after that one.
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 5));
}

type Stamps<T> = Readonly<Record<string, readonly [thing: T, ...unknown[]]>>;

/** Starts a room on this storage that may write `rows` more. It treats changes as TinyBase's server does: accept, then apply. */
function startRoom({ storage }: TestStorage, onError = rethrow, rows = DAILY_ROWS) {
  const store = createMergeableStore();
  const budget = {
    spend: (spent: number) => void (rows -= spent),
    refusal: (wanted: number) => (wanted > rows ? 'daily_rows' : undefined),
  } as const;
  const records = createRoomRecords(store, storage, budget, onError);
  records.load();
  function accept(
    tables: Stamps<Stamps<Stamps<CellOrUndefined>>>,
    values: Stamps<CellOrUndefined>,
  ) {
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
    close: records.close,
    receive(changes: MergeableChanges): void {
      accept(changes[0][0], changes[1][0]);
      store.applyMergeableChanges(changes);
    },
    /** Sends everything a device has, and gives it everything the room has. */
    async sync(device: MergeableStore): Promise<void> {
      const [[tables], [values]] = device.getMergeableContent();
      accept(tables, values);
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

it('saves nothing once it is closed, not even what was waiting', async () => {
  const test = createTestStorage();
  const room = startRoom(test);
  const device = createMergeableStore();
  device.setCell('recipes', 'r1', 'title', 'Mole');
  const waiting = room.sync(device);
  await Promise.resolve(); // The save is planned by now.
  room.close();
  await waiting;
  const quiet = startRoom(test);
  quiet.close(); // Nothing was waiting in this one.
  await quiet.sync(device);
  expect(test.state.written).toBe(0);
});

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

  it('refuses a value it could not load again', async () => {
    const room = startRoom(createTestStorage());
    expect(() => room.receive([[{ t: [{ r: [{ a: [`${MARK}x`] }] }] }], [{}], 1])).toThrow(
      'invalid',
    );
  });

  it('sets a bucket aside if TinyBase silently refuses to load it', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    addRecipes(device, 20);
    await startRoom(test).sync(device);
    test.run(
      `UPDATE buckets SET records = '{"[\\"t\\",\\"bad\\"]":{"a":["","${MARK}x"]},' || substr(records, 2)
       WHERE id = 3`,
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const again = startRoom(test);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(test.run('SELECT id FROM buckets WHERE id < 0')).toHaveLength(1);
    await again.sync(device);
    expectSame(startRoom(test).store, device);
  });

  it('never erases stored cells that the store lacks, nor replaces newer ones', async () => {
    const test = createTestStorage();
    const device = createMergeableStore();
    device.setRow('recipes', 'r1', { title: 'Mole', notes: 'Con ajonjolí' });
    const old = copyOf(device);
    old.setCell('recipes', 'r1', 'minutes', 30);
    await later();
    device.setCell('recipes', 'r1', 'title', 'Mole negro');
    const lacking = startRoom(test); // Loads before there is anything to load.
    await startRoom(test).sync(device);
    await lacking.sync(old);
    expect(startRoom(test).store.getRow('recipes', 'r1')).toEqual({
      title: 'Mole negro',
      notes: 'Con ajonjolí',
      minutes: 30,
    });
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

  it('refuses a message of too many small parts, but not the densest a device can send', () => {
    const cells = (one: string) => `\n["id",3,{${one.repeat((MAX_MESSAGE - 100) / one.length)}}]`;
    expect(isReadable(cells('"a":[1,"P9dl0np---0uDPkG"],'))).toBe(true);
    expect(isReadable(cells('"a":[],'))).toBe(false);
    expect(isReadable(`\n[${'{},'.repeat(MAX_NESTED)}`)).toBe(false);
  });

  it('stops when there are no rows left, counting those written before a restart', async () => {
    const test = createTestStorage();
    const day = new Date().toISOString().slice(0, 10);
    startRoom(test);
    test.run(`INSERT INTO buckets VALUES (0, '{}', '${day}', 9), (1, '{}', '2026-12-23', 900)`);
    const room = startRoom(test, rethrow, 10);
    room.receive(cell('r1', 'fits'));
    await saved();
    for (let i = 0; i < 20; i++) {
      expect(reasonOf(() => room.receive(cell('r1', 'no')))).toBe('daily_rows');
    }
    await saved();
    expect(room.store.getCell('t', 'r1', 'a')).toBe('fits');
    expect(test.state.written).toBe(1);
    expectSame(startRoom(test).store, room.store);
  });

  it('counts every message that waits for the same save', () => {
    const room = startRoom(createTestStorage(), rethrow, 3);
    const reasons = Array.from({ length: 60 }, (_, i) =>
      reasonOf(() => room.receive(cell(`row ${i}`, 'x'))),
    );
    expect(reasons).toContain('daily_rows');
    expect(room.store.getRowCount('t')).toBeGreaterThan(0);
  });

  it('reads and writes nothing when a message brings nothing new', async () => {
    const test = createTestStorage();
    const room = startRoom(test);
    const same = cell('r1', 'x');
    room.receive(same);
    await saved();
    const before = { ...test.state };
    for (let i = 0; i < 20; i++) {
      room.receive(same);
      await saved();
    }
    expect(test.state).toEqual(before);
  });

  it('saves a change that arrives together with a repeated message', async () => {
    const test = createTestStorage();
    const room = startRoom(test);
    const change = cell('r1', 'x');
    room.receive(change);
    await Promise.resolve();
    room.receive(change);
    await saved();
    expectSame(startRoom(test).store, room.store);
    expect(test.state.written).toBe(1);
  });

  it.each([
    ['text', '\u0001', 'ok', 'a'],
    ['a lone surrogate', '\uD800', 'ok', 'a'],
    ['a name', 'x', 'ok', '\u0001'],
    ['an ID', 'x', '\u0001', 'a'],
  ])(
    'never stores more than the limit of a bucket, whatever is in %s',
    async (_n, value, id, name) => {
      const test = createTestStorage();
      const room = startRoom(test);
      const repeat = (text: string) => (/^[a-z]/.test(text) ? text : text.repeat(15_000));
      for (let i = 0; i < 700; i++) {
        reasonOf(() => room.receive(cell(`${i} ${repeat(id)}`, repeat(value), repeat(name))));
        if (i % 20 === 0) await saved();
      }
      await saved();
      const [largest] = test.run('SELECT max(length(CAST(records AS BLOB))) AS bytes FROM buckets');
      expect(Number(largest?.bytes)).toBeGreaterThan(MAX_BUCKET / 10);
      expect(Number(largest?.bytes)).toBeLessThan(MAX_BUCKET / 3);
      expectSame(startRoom(test).store, room.store);
    },
    // Writes about 10 MB of text; the lone-surrogate case takes over 2 s here and over 5 s on CI.
    30_000,
  );

  it('keeps the stored bucket and goes on if the new one could not be stored', async () => {
    const test = createTestStorage();
    const huge = JSON.stringify({ '["t","old"]': { a: ['', 'x'.repeat(7_400_000)] } });
    const room = startRoom(test); // Loads before it is there, so it does not know its size.
    test.run(`INSERT INTO buckets VALUES (0, '${huge}', '', 0)`);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (let i = 0; i < 60; i++) room.receive(cell(`r${i}`, undefined, 'x'.repeat(50_000)));
    await saved();
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(test.run('SELECT length(records) AS size FROM buckets WHERE id = 0')).toEqual([
      { size: huge.length },
    ]);
  });

  it('saves what came just before a refused message', async () => {
    const test = createTestStorage();
    const room = startRoom(test);
    room.receive(cell('r1', 'fits'));
    expect(reasonOf(() => room.receive(cell('r2', 'x'.repeat(MAX_RECORD))))).toBe('too_large');
    await saved();
    expect(startRoom(test).store.getTables()).toEqual({ t: { r1: { a: 'fits' } } });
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
