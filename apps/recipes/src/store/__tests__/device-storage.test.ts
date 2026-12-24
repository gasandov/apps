import { createAppStore } from '../create-store';
import { createDeviceStorage, type StorageBackend, type StorageStatus } from '../device-storage';
// The web persister by name: a real TinyBase one, over the fake localStorage below.
import * as webBackend from '../persister.web';
import { addRecipe, deleteRecipe, listRecipeIds } from '../recipes';
import { pastaInput, testDeps } from './helpers';

const KEY = 'recipes';
const saved = new Map<string, string>();
let diskFull = false;
const setItem = jest.fn((key: string, value: string) => {
  if (diskFull) {
    throw new Error('QuotaExceededError');
  }
  saved.set(key, value);
});

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function open(backend: StorageBackend = webBackend) {
  const store = createAppStore();
  const statuses: StorageStatus[] = [];
  const storage = createDeviceStorage(store, backend, (status) => statuses.push(status));
  return { store, storage, statuses, prepare: jest.fn() };
}

/** Opens the app again and lists what was saved. */
async function savedRecipeIds(): Promise<string[]> {
  const { store, storage, prepare } = open();
  await storage.start(prepare);
  storage.close();
  return listRecipeIds(store);
}

beforeEach(() => {
  saved.clear();
  diskFull = false;
  setItem.mockClear();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key: string) => saved.get(key) ?? null, setItem },
  });
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'localStorage');
});

describe('saving', () => {
  it('starts empty on a first launch and saves every change', async () => {
    const { store, storage, statuses, prepare } = open();
    await storage.start(prepare);
    expect(prepare).toHaveBeenCalledTimes(1);
    const id = addRecipe(store, pastaInput(), testDeps());
    await settle();
    expect(statuses).toEqual(['ok', 'ok']);
    await expect(savedRecipeIds()).resolves.toEqual([id]);

    deleteRecipe(store, id);
    await settle();
    await expect(savedRecipeIds()).resolves.toEqual([]);
  });

  it('does not write when a transaction changes nothing', async () => {
    const { store, storage, prepare } = open();
    await storage.start(prepare);
    setItem.mockClear();
    store.transaction(() => undefined);
    await settle();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('reports a failed write, though TinyBase does not, then recovers', async () => {
    const { store, storage, statuses, prepare } = open();
    await storage.start(prepare);
    diskFull = true;
    const id = addRecipe(store, pastaInput(), testDeps());
    await expect(storage.save()).resolves.toBe(false);
    expect(statuses.at(-1)).toBe('saveFailed');
    await expect(savedRecipeIds()).resolves.toEqual([]);

    diskFull = false;
    await expect(storage.save()).resolves.toBe(true);
    expect(statuses.at(-1)).toBe('ok');
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });

  it('reports a first save that fails', async () => {
    diskFull = true;
    const { storage, statuses, prepare } = open();
    await storage.start(prepare);
    expect(statuses).toEqual(['saveFailed']);
  });

  it('reports a save TinyBase skipped as not saved', async () => {
    const skipping: StorageBackend = {
      hasSavedData: () => false,
      createAppPersister: () => ({
        load: async () => undefined,
        save: async () => undefined,
        getStats: () => ({ saves: 0 }),
        destroy: async () => undefined,
      }),
    };
    const { storage, statuses, prepare } = open(skipping);
    await storage.start(prepare);
    expect(statuses).toEqual(['saveFailed']);
  });

  it('does not claim to have saved after closing', async () => {
    const { storage, statuses, prepare } = open();
    await storage.start(prepare);
    const pending = storage.save();
    storage.close();
    await expect(pending).resolves.toBe(false);
    expect(statuses).toEqual(['ok']);
  });
});

describe('data that cannot be read', () => {
  it('is left untouched, whatever changes later', async () => {
    const unreadable = '[[{"recipes":';
    saved.set(KEY, unreadable);
    const { store, storage, statuses, prepare } = open();
    await storage.start(prepare);
    addRecipe(store, pastaInput(), testDeps());
    await settle();
    await expect(storage.save()).resolves.toBe(false);
    storage.close();
    expect(statuses).toEqual(['memoryOnly']);
    expect(prepare).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
    expect(saved.get(KEY)).toBe(unreadable);
  });

  it('covers a browser that blocks storage', async () => {
    const blocked: StorageBackend = {
      ...webBackend,
      hasSavedData: () => {
        throw new Error('SecurityError');
      },
    };
    const { storage, statuses, prepare } = open(blocked);
    await storage.start(prepare);
    await expect(storage.save()).resolves.toBe(false);
    expect(statuses).toEqual(['memoryOnly']);
  });
});
