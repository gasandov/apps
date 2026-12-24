import { DatabaseSync } from 'node:sqlite';
import type { RoomStorage } from 'cloudflare:workers';
import { createMergeableStore, type MergeableStore } from 'tinybase';
import { describe, expect, it, vi } from 'vitest';
import { BUCKETS, createRoomPersister } from './room-persister';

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
        return { toArray: () => rows };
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
  return { storage, state };
}

type TestStorage = ReturnType<typeof createTestStorage>;

/** Starts a room on this storage the way TinyBase's server does. */
async function startRoom(
  { storage }: TestStorage,
  onError = (error: unknown): void => {
    throw error;
  },
) {
  const store = createMergeableStore();
  const persister = createRoomPersister(store, storage, onError);
  await persister.load();
  await persister.startAutoSave();
  return store;
}

function addRecipes(store: MergeableStore, count: number) {
  store.transaction(() => {
    for (let recipe = 0; recipe < count; recipe++) {
      store.setRow('recipes', `r${recipe}`, { title: `Receta ${recipe}`, cookMinutes: null });
      for (let position = 0; position < 16; position++) {
        store.setRow('parts', `r${recipe}-${position}`, { recipeId: `r${recipe}`, position });
      }
    }
  });
}

/** Lets a save that a change started finish. */
const saved = () => new Promise((resolve) => setTimeout(resolve));

describe('room persister', () => {
  it('loads the same content and hashes it saved', async () => {
    const test = createTestStorage();
    const store = await startRoom(test);
    store.setTables({
      recipes: { r1: { title: 'Mole "poblano"', minutes: null, tags: ['cena'], big: { a: 1 } } },
      '': { '': { '': 'ids can be empty' } },
      ['__proto__']: { constructor: { toString: 1 } },
    });
    store.setValues({ theme: 'dark', count: 0 });
    store.setCell('recipes', 'r2', 'title', 'Pozole');
    store.delRow('recipes', 'r2').delValue('count');
    await saved();
    const again = await startRoom(test);
    expect(again.getContent()).toEqual(store.getContent());
    expect(again.getMergeableContentHashes()).toEqual(store.getMergeableContentHashes());
    expect(again.getMergeableContent()).toEqual(store.getMergeableContent());
  });

  it('remembers deletions, so an old copy does not bring a record back', async () => {
    const test = createTestStorage();
    const store = await startRoom(test);
    store.setCell('recipes', 'r1', 'title', 'Mole');
    const oldCopy = createMergeableStore().setMergeableContent(store.getMergeableContent());
    store.delRow('recipes', 'r1');
    await saved();
    const again = await startRoom(test);
    again.merge(oldCopy);
    expect(again.getTables()).toEqual({});
  });

  it('writes nothing on a restart, and one row for one edit', async () => {
    const test = createTestStorage();
    const store = await startRoom(test);
    addRecipes(store, 100);
    await saved();
    expect(test.state.written).toBeLessThanOrEqual(BUCKETS);

    test.state.written = 0;
    const again = await startRoom(test);
    await saved();
    expect(test.state.written).toBe(0);

    again.setCell('recipes', 'r7', 'title', 'Otra');
    await saved();
    expect(test.state.written).toBe(1);
    expect((await startRoom(test)).getMergeableContent()).toEqual(again.getMergeableContent());
  });

  it('spreads records over the buckets evenly', async () => {
    const test = createTestStorage();
    addRecipes(await startRoom(test), 500);
    await saved();
    const sizes = test.storage.sql
      .exec('SELECT length(records) AS size FROM buckets')
      .toArray()
      .map(({ size }) => Number(size));
    expect(sizes).toHaveLength(BUCKETS);
    expect(Math.max(...sizes)).toBeLessThan(2 * Math.min(...sizes));
  });

  it('saves all of a change or nothing, and what was not saved can be sent again', async () => {
    const test = createTestStorage();
    const onError = vi.fn();
    const store = await startRoom(test, onError);
    addRecipes(store, 1);
    await saved();
    const before = store.getMergeableContent();

    test.state.failAfterWrites = test.state.written + 3;
    addRecipes(store, 2);
    await saved();
    expect(onError).toHaveBeenCalledOnce();

    test.state.failAfterWrites = Infinity;
    const again = await startRoom(test);
    expect(again.getMergeableContent()).toEqual(before);
    // The hashes differ from the device's, which is how sync knows there is something to send.
    expect(again.getMergeableContentHashes()).not.toEqual(store.getMergeableContentHashes());
    again.merge(store);
    await saved();
    expect((await startRoom(test)).getTables()).toEqual(store.getTables());
  });

  it('reports a failed load', async () => {
    const test = createTestStorage();
    await startRoom(test);
    test.storage.sql.exec('INSERT INTO buckets (id, records) VALUES (0, ?)', 'not JSON');
    const onError = vi.fn();
    await startRoom(test, onError);
    expect(onError).toHaveBeenCalled();
  });
});
