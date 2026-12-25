import { FakeIndexedDb, installGlobals, settle } from '@/test-utils/fake-indexed-db';

import { createDatabase } from '../indexed-db.web';
import { StorageRefusedError } from '../storage-refused-error';

let fake: FakeIndexedDb;
let restoreGlobals: () => void;

beforeEach(() => {
  fake = new FakeIndexedDb();
  restoreGlobals = installGlobals({ indexedDB: fake, localStorage: { length: 0 } });
});

afterEach(() => restoreGlobals());

const signal = () => new AbortController().signal;

function put(database: ReturnType<typeof createDatabase>, value: string, stop = signal()) {
  return database.run(
    'readwrite',
    (store) => {
      store.put(value, 'key');
      return () => undefined;
    },
    stop,
  );
}

function get(database: ReturnType<typeof createDatabase>) {
  return database.run<unknown>(
    'readonly',
    (store) => {
      const request = store.get('key');
      return () => request.result;
    },
    signal(),
  );
}

describe('createDatabase', () => {
  it('keeps values and uses one connection', async () => {
    const database = createDatabase('db', 'store');
    await put(database, 'a');
    await expect(get(database)).resolves.toBe('a');
    expect(fake.connections).toHaveLength(1);
  });

  it('rejects a write that fails at the end, and keeps the old value', async () => {
    const database = createDatabase('db', 'store');
    await put(database, 'a');
    fake.diskFull = true;
    await expect(put(database, 'b')).rejects.toMatchObject({ name: 'QuotaExceededError' });
    await expect(get(database)).resolves.toBe('a');
  });

  it.each(['onclose', 'onversionchange'] as const)('connects again after %s', async (event) => {
    const database = createDatabase('db', 'store');
    await put(database, 'a');
    fake.connections[0]?.[event]?.();
    await expect(get(database)).resolves.toBe('a');
    expect(fake.connections[0]?.closed).toBe(true); // So it blocks no other tab.
    expect(fake.connections).toHaveLength(2);
  });

  it('connects again if the connection was closed without a word', async () => {
    const database = createDatabase('db', 'store');
    await put(database, 'a');
    fake.connections[0]?.close();
    await expect(get(database)).resolves.toBe('a');
  });

  it('cancels a stuck write, which then never happens', async () => {
    const database = createDatabase('db', 'store');
    await put(database, 'a');
    fake.stuckWrites = true;
    const controller = new AbortController();
    const stuck = put(database, 'b', controller.signal);
    await settle();
    controller.abort();
    await expect(stuck).rejects.toThrow('cancelled');
    fake.release();
    await expect(get(database)).resolves.toBe('a');
  });

  it('opens a new connection after a stuck one, and closes that one if it ever opens', async () => {
    const database = createDatabase('db', 'store');
    fake.stuckOpen = true;
    const controller = new AbortController();
    const stuck = put(database, 'late', controller.signal);
    controller.abort();
    fake.stuckOpen = false;
    await put(database, 'a');
    fake.release();
    await expect(stuck).rejects.toBeDefined();
    await settle();
    await expect(get(database)).resolves.toBe('a');
    expect(fake.connections.map(({ closed }) => closed)).toEqual([false, true]);
  });

  it('tells refused storage from a database that cannot be opened', async () => {
    const database = createDatabase('db', 'store');
    fake.openError = 'VersionError';
    await expect(get(database)).rejects.toMatchObject({ name: 'VersionError' });
    fake.openError = 'UnknownError';
    await expect(get(database)).rejects.toMatchObject({ name: 'UnknownError' });
    fake.openError = 'SecurityError';
    await expect(get(database)).rejects.toBeInstanceOf(StorageRefusedError);
    fake.openError = 'InvalidStateError';
    await expect(get(database)).rejects.toBeInstanceOf(StorageRefusedError);
  });

  it('counts a missing IndexedDB, or a blocked localStorage, as refused storage', async () => {
    const database = createDatabase('db', 'store');
    const restore = installGlobals({ indexedDB: undefined });
    await expect(get(database)).rejects.toBeInstanceOf(StorageRefusedError);
    restore();
    fake.openError = 'UnknownError'; // What Chrome says when the user blocks cookies.
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
    await expect(get(database)).rejects.toBeInstanceOf(StorageRefusedError);
  });
});
