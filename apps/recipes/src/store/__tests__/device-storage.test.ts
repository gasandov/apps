import { removePhotoOnceSaved } from '@/lib/photo-cleanup';
import { settle } from '@/test-utils/fake-indexed-db';

import { exportContent, mergeContent } from '../mergeable-content';
import { addRecipe, deleteRecipe, updateRecipe } from '../recipes';
import type { CreateStorageBackend } from '../storage-backend';
import { pastaInput, testDeps } from './helpers';
import { createFakeBrowser, DB_NAME, openTab, savedRecipeIds } from './web-storage-helpers';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

// These tests use the real web backend, over a fake IndexedDB.
let browser: ReturnType<typeof createFakeBrowser>;

beforeEach(() => {
  browser = createFakeBrowser();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  browser.restore();
  jest.restoreAllMocks();
});

describe('saving', () => {
  it('starts empty on a first launch and saves every change', async () => {
    const { store, storage, statuses, prepare } = openTab();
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
    const { store, storage, prepare } = openTab();
    await storage.start(prepare);
    const { writes } = browser.indexedDb;
    store.transaction(() => undefined);
    await settle();
    expect(browser.indexedDb.writes).toBe(writes);
  });

  it('saves what is merged from elsewhere, and makes deletions win', async () => {
    const [here, there] = [openTab(), openTab()];
    await here.storage.start(here.prepare);
    const deps = testDeps();
    const id = addRecipe(here.store, pastaInput(), deps);
    await mergeContent(there.store, exportContent(here.store).text);
    deleteRecipe(there.store, id);
    updateRecipe(here.store, id, pastaInput({ title: 'Otra' }), deps);
    const { text } = exportContent(there.store);
    await here.storage.merge(() => mergeContent(here.store, text));
    expect(here.store.getTable('recipes')).toEqual({});
    await settle();
    await expect(savedRecipeIds()).resolves.toEqual([]);
  });

  it('reports a failed write, then recovers', async () => {
    const { store, storage, statuses, prepare } = openTab();
    await storage.start(prepare);
    browser.indexedDb.diskFull = true;
    const id = addRecipe(store, pastaInput(), testDeps());
    await expect(storage.save()).resolves.toBe(false);
    expect(statuses.at(-1)).toBe('saveFailed');
    await expect(savedRecipeIds()).resolves.toEqual([]);

    browser.indexedDb.diskFull = false;
    await expect(storage.save()).resolves.toBe(true);
    expect(statuses.at(-1)).toBe('ok');
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });

  it('reports a first save that fails', async () => {
    browser.indexedDb.diskFull = true;
    const { storage, statuses, prepare } = openTab();
    await storage.start(prepare);
    expect(statuses).toEqual(['saveFailed']);
  });

  it('does not claim to have saved after closing', async () => {
    const { storage, statuses, prepare } = openTab();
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
    const { store, storage, prepare } = openTab();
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
    browser.indexedDb.diskFull = true;
    deleteRecipe(store, ids[0] ?? '');
    discard('photo:a');
    await expect(storage.save()).resolves.toBe(false);
    updateRecipe(store, ids[1] ?? '', pastaInput({ photoUri: '' }), testDeps());
    discard('photo:b');
    await expect(storage.save()).resolves.toBe(false);
    expect(removePhoto).not.toHaveBeenCalled();

    browser.indexedDb.diskFull = false;
    await storage.save();
    await storage.save();
    expect(removePhoto.mock.calls).toEqual([['photo:a'], ['photo:b']]);
  });

  it('are kept if a recipe uses them again by then', async () => {
    const { store, storage, ids, removePhoto, discard } = await openWithPhotos('photo:a');
    const id = ids[0] ?? '';
    browser.indexedDb.diskFull = true;
    updateRecipe(store, id, pastaInput({ photoUri: '' }), testDeps());
    discard('photo:a');
    await storage.save();
    updateRecipe(store, id, pastaInput({ photoUri: 'photo:a' }), testDeps());
    browser.indexedDb.diskFull = false;
    await expect(storage.save()).resolves.toBe(true);
    expect(removePhoto).not.toHaveBeenCalled();
  });

  it('are not deleted by a save that started before the change', async () => {
    const endings: (() => void)[] = [];
    const slow: CreateStorageBackend = () => ({
      load: async () => undefined,
      save: () => new Promise<void>((resolve) => endings.push(resolve)),
      close: () => undefined,
    });
    const { store, storage, prepare } = openTab(slow);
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
    browser.indexedDb.records(DB_NAME).set('version', 'a').set('content', unreadable);
    const { store, storage, statuses, prepare } = openTab();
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
    expect(browser.indexedDb.writes).toBe(0);
    expect(browser.indexedDb.records(DB_NAME).get('content')).toBe(unreadable);
  });

  it('covers half a saved copy', async () => {
    browser.indexedDb.records(DB_NAME).set('content', '[[{},"",0],[{},"",0]]');
    const { storage, statuses, prepare } = openTab();
    await storage.start(prepare);
    expect(statuses).toEqual(['memoryOnly']);
  });
});

describe('a browser that refuses storage', () => {
  it('starts as on a first launch, but says that nothing is saved', async () => {
    browser.indexedDb.openError = 'SecurityError';
    const { storage, statuses, prepare } = openTab();
    await storage.start(prepare);
    await expect(storage.save()).resolves.toBe(false);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual(['refused']);
  });
});
