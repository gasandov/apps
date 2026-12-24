import { removePhotoOnceSaved } from '@/lib/photo-cleanup';

import { createAppStore } from '../create-store';
import { createDeviceStorage, type StorageBackend, type StorageStatus } from '../device-storage';
// The web persister by name: a real TinyBase one, over the fake localStorage below.
import * as webBackend from '../persister.web';
import { addRecipe, deleteRecipe, listRecipeIds, updateRecipe } from '../recipes';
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

describe('photos no recipe uses any more', () => {
  /** An open app with one saved recipe per photo, and a way to delete recipe and photo. */
  async function openWithPhotos(...photos: string[]) {
    const { store, storage, prepare } = open();
    await storage.start(prepare);
    const deps = testDeps();
    const ids = photos.map((photoUri) => addRecipe(store, pastaInput({ photoUri }), deps));
    await storage.save();
    const removePhoto = jest.fn();
    const discard = (photo: string) =>
      removePhotoOnceSaved(photo, store, storage.whenSaved, removePhoto);
    return { store, storage, ids, removePhoto, discard };
  }

  it('are deleted only after the save', async () => {
    const { store, storage, ids, removePhoto, discard } = await openWithPhotos('photo:a');
    deleteRecipe(store, ids[0] ?? '');
    discard('photo:a');
    expect(removePhoto).not.toHaveBeenCalled();
    await storage.save();
    expect(removePhoto.mock.calls).toEqual([['photo:a']]);
  });

  it('are kept while saves fail, then all deleted once by a later save', async () => {
    const { store, storage, ids, removePhoto, discard } = await openWithPhotos(
      'photo:a',
      'photo:b',
    );
    diskFull = true;
    deleteRecipe(store, ids[0] ?? '');
    discard('photo:a');
    await expect(storage.save()).resolves.toBe(false);
    updateRecipe(store, ids[1] ?? '', pastaInput({ photoUri: '' }), testDeps());
    discard('photo:b');
    await expect(storage.save()).resolves.toBe(false);
    expect(removePhoto).not.toHaveBeenCalled();

    diskFull = false;
    await storage.save();
    await storage.save();
    expect(removePhoto.mock.calls).toEqual([['photo:a'], ['photo:b']]);
  });

  it('are kept if a recipe uses them again by then', async () => {
    const { store, storage, ids, removePhoto, discard } = await openWithPhotos('photo:a');
    const id = ids[0] ?? '';
    diskFull = true;
    updateRecipe(store, id, pastaInput({ photoUri: '' }), testDeps());
    discard('photo:a');
    await storage.save();
    updateRecipe(store, id, pastaInput({ photoUri: 'photo:a' }), testDeps());
    diskFull = false;
    await expect(storage.save()).resolves.toBe(true);
    expect(removePhoto).not.toHaveBeenCalled();
  });

  it('are not deleted by a save that started before the change', async () => {
    const endings: (() => void)[] = [];
    let saves = 0;
    const slow: StorageBackend = {
      hasSavedData: () => false,
      createAppPersister: () => ({
        load: async () => undefined,
        save: () => {
          saves++;
          return new Promise<void>((resolve) => endings.push(resolve));
        },
        getStats: () => ({ saves }),
        destroy: async () => undefined,
      }),
    };
    const { store, storage, prepare } = open(slow);
    void storage.start(prepare);
    await settle(); // The first save is now running.
    const removePhoto = jest.fn();
    removePhotoOnceSaved('photo:a', store, storage.whenSaved, removePhoto);
    endings[0]?.();
    await settle();
    expect(removePhoto).not.toHaveBeenCalled();
    endings[1]?.();
    await settle();
    expect(removePhoto).toHaveBeenCalledTimes(1);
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
    const removePhoto = jest.fn();
    removePhotoOnceSaved('photo:a', store, storage.whenSaved, removePhoto);
    await expect(storage.save()).resolves.toBe(false);
    expect(removePhoto).not.toHaveBeenCalled();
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
