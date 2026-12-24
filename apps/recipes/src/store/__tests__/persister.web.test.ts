import { createLocalPersister } from 'tinybase/persisters/persister-browser/with-schemas';
import { createMergeableStore } from 'tinybase/with-schemas';

import { removePhotoOnceSaved } from '@/lib/photo-cleanup';
import { settle } from '@/test-utils/fake-indexed-db';

import { createAppStore } from '../create-store';
import { contentHash } from '../mergeable-content';
import { LOAD_LIMIT_MS, SAVE_LIMIT_MS } from '../persister.web';
import { addRecipe, deleteRecipe, listRecipeIds } from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import { pastaInput, testDeps } from './helpers';
import {
  createFakeBrowser,
  DB_NAME,
  OLD_KEY,
  openTab,
  savedRecipeIds,
  startTab,
} from './web-storage-helpers';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

let browser: ReturnType<typeof createFakeBrowser>;

/** Dependencies whose ids don't clash with another tab's. */
const depsOf = (tab: string) => {
  const deps = testDeps();
  return { ...deps, newId: () => `${tab}-${deps.newId()}` };
};

const titleOf = (tab: Awaited<ReturnType<typeof startTab>>, id: string) =>
  tab.store.getCell('recipes', id, 'title');

beforeEach(() => {
  browser = createFakeBrowser();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  browser.restore();
  jest.restoreAllMocks();
});

describe('what is saved', () => {
  it('includes a deletion of a recipe this device never had', async () => {
    const tab = await startTab();
    const other = createAppStore();
    const id = addRecipe(other, pastaInput(), testDeps());
    const before = other.getMergeableContent();
    deleteRecipe(other, id);
    tab.store.applyMergeableChanges(other.getMergeableContent());
    await settle();

    const reloaded = await startTab();
    expect(contentHash(reloaded.store)).toBe(contentHash(tab.store));
    // An older copy of the recipe turns up, as from a device that was offline.
    reloaded.store.applyMergeableChanges(before);
    expect(listRecipeIds(reloaded.store)).toEqual([]);
  });

  it('includes a newer time stamp on a value that stays the same', async () => {
    const tab = await startTab();
    const id = addRecipe(tab.store, pastaInput({ title: 'Igual' }), testDeps());
    await settle();
    const later = (ms: number, title: string) => {
      const store = createMergeableStore(`later-${ms}`, () => Date.now() + ms);
      store.setCell('recipes', id, 'title', title);
      return store.getMergeableContent();
    };
    tab.store.applyMergeableChanges(later(20_000, 'Igual'));
    await settle();

    const reloaded = await startTab();
    expect(contentHash(reloaded.store)).toBe(contentHash(tab.store));
    reloaded.store.applyMergeableChanges(later(10_000, 'Más vieja'));
    expect(titleOf(reloaded, id)).toBe('Igual');
  });

  it('is not written again when nothing changed', async () => {
    const tab = await startTab();
    addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    const { writes } = browser.indexedDb;
    await savedRecipeIds();
    await tab.storage.save();
    await settle();
    expect(browser.indexedDb.writes).toBe(writes);
  });

  it('is written again if someone deleted it meanwhile', async () => {
    const tab = await startTab();
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    browser.indexedDb.records(DB_NAME).clear();
    await expect(tab.storage.save()).resolves.toBe(true);
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });
});

describe('several tabs', () => {
  it('show each other’s changes, without saving them again and again', async () => {
    const [one, two] = [await startTab(), await startTab()];
    const { writes } = browser.indexedDb;
    const fromOne = addRecipe(one.store, pastaInput(), depsOf('one'));
    await settle();
    expect(listRecipeIds(two.store)).toEqual([fromOne]);
    deleteRecipe(two.store, fromOne);
    await settle();
    expect(listRecipeIds(one.store)).toEqual([]);
    expect(browser.indexedDb.writes).toBe(writes + 2);
  });

  it('keep both changes when they save at the same time', async () => {
    const [one, two] = [await startTab(), await startTab()];
    const ids = [
      addRecipe(one.store, pastaInput(), depsOf('one')),
      addRecipe(two.store, pastaInput(), depsOf('two')),
    ];
    await settle();
    expect(listRecipeIds(one.store).sort()).toEqual(ids);
    expect(listRecipeIds(two.store).sort()).toEqual(ids);
    expect((await savedRecipeIds()).sort()).toEqual(ids);
  });

  it('never lose newer data to a tab that missed it', async () => {
    const [stale, fresh] = [await startTab(), await startTab()];
    const deleted = addRecipe(fresh.store, pastaInput(), depsOf('fresh'));
    await settle();
    browser.setAsleep(true);
    deleteRecipe(fresh.store, deleted);
    const added = addRecipe(fresh.store, pastaInput(), depsOf('new'));
    await settle();
    expect(listRecipeIds(stale.store)).toEqual([deleted]);

    const fromStale = addRecipe(stale.store, pastaInput(), depsOf('stale'));
    await settle();
    expect((await savedRecipeIds()).sort()).toEqual([added, fromStale].sort());
  });

  it('catch up when the user goes back to them', async () => {
    const [stale, fresh] = [await startTab(), await startTab()];
    browser.setAsleep(true);
    const id = addRecipe(fresh.store, pastaInput(), testDeps());
    await settle();
    expect(listRecipeIds(stale.store)).toEqual([]);
    browser.showTabs();
    await settle();
    expect(listRecipeIds(stale.store)).toEqual([id]);
  });

  it('do not overwrite a saved copy they cannot read', async () => {
    const tab = await startTab();
    const records = browser.indexedDb.records(DB_NAME);
    records.set('version', 'from a newer app').set('content', '{"new":"format"}');
    addRecipe(tab.store, pastaInput(), testDeps());
    await expect(tab.storage.save()).resolves.toBe(false);
    expect(browser.indexedDb.records(DB_NAME).get('content')).toBe('{"new":"format"}');
  });
});

describe('moving the old localStorage entry', () => {
  /** Saves recipes the way the app did before, and returns their ids. */
  async function saveOldEntry(tab = 'old'): Promise<string[]> {
    const store = createAppStore();
    const deps = depsOf(tab);
    addSampleRecipes(store, [pastaInput(), pastaInput()], deps);
    deleteRecipe(store, addRecipe(store, pastaInput(), deps));
    await createLocalPersister(store, OLD_KEY).save();
    return listRecipeIds(store).sort();
  }

  it('keeps every recipe, then deletes the entry', async () => {
    const ids = await saveOldEntry();
    const tab = openTab();
    await tab.storage.start(() => void addSampleRecipes(tab.store));
    expect(tab.statuses).toEqual(['ok']);
    expect(listRecipeIds(tab.store).sort()).toEqual(ids); // And no new samples.
    expect(browser.oldStorage.size).toBe(0);
    expect((await savedRecipeIds()).sort()).toEqual(ids);
  });

  it('starts over after being interrupted at any step', async () => {
    const ids = await saveOldEntry();
    const entry = browser.oldStorage.get(OLD_KEY) ?? '';
    // Interrupted before the write.
    browser.indexedDb.stuckWrites = true;
    const first = openTab();
    void first.storage.start(first.prepare);
    await settle();
    first.storage.close();
    expect(browser.oldStorage.get(OLD_KEY)).toBe(entry);
    browser.indexedDb.release();
    expect((await savedRecipeIds()).sort()).toEqual(ids);
    expect(browser.oldStorage.size).toBe(0);
    // Interrupted after the write but before deleting the entry.
    browser.oldStorage.set(OLD_KEY, entry);
    expect((await savedRecipeIds()).sort()).toEqual(ids);
    expect(browser.oldStorage.size).toBe(0);
  });

  it('works in two tabs at once', async () => {
    const ids = await saveOldEntry();
    const tabs = [openTab(), openTab()];
    await Promise.all(
      tabs.map(({ store, storage }) => storage.start(() => void addSampleRecipes(store))),
    );
    await settle();
    for (const { store } of tabs) {
      expect(listRecipeIds(store).sort()).toEqual(ids);
    }
    expect((await savedRecipeIds()).sort()).toEqual(ids);
    expect(browser.oldStorage.size).toBe(0);
  });

  it('merges an entry written later by a tab with the old version', async () => {
    const fromFirst = await saveOldEntry('first');
    const tab = await startTab();
    const fromSecond = await saveOldEntry('second');
    tab.storage.close();
    expect((await savedRecipeIds()).sort()).toEqual([...fromFirst, ...fromSecond].sort());
  });

  it('keeps an entry that changed during the move, for the next launch', async () => {
    const fromFirst = await saveOldEntry('first');
    browser.indexedDb.stuckWrites = true;
    const tab = openTab();
    const starting = tab.storage.start(tab.prepare);
    await settle();
    const fromSecond = await saveOldEntry('second');
    browser.indexedDb.release();
    await starting;
    expect(browser.oldStorage.size).toBe(1);
    expect((await savedRecipeIds()).sort()).toEqual([...fromFirst, ...fromSecond].sort());
    expect(browser.oldStorage.size).toBe(0);
  });

  it('keeps the entry and says so while the write fails, then finishes on a retry', async () => {
    const ids = await saveOldEntry();
    const entry = browser.oldStorage.get(OLD_KEY);
    browser.indexedDb.diskFull = true;
    const tab = await startTab();
    expect(tab.statuses).toEqual(['saveFailed']);
    expect(listRecipeIds(tab.store).sort()).toEqual(ids);
    expect(browser.oldStorage.get(OLD_KEY)).toBe(entry);
    browser.indexedDb.diskFull = false;
    await expect(tab.storage.save()).resolves.toBe(true);
    expect(tab.statuses.at(-1)).toBe('ok');
    expect(browser.oldStorage.size).toBe(0);
  });

  it('leaves an unreadable entry alone and saves nothing', async () => {
    browser.oldStorage.set(OLD_KEY, '[[{"recipes":');
    const tab = await startTab();
    addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    expect(tab.statuses).toEqual(['memoryOnly']);
    expect(tab.prepare).not.toHaveBeenCalled();
    expect(browser.oldStorage.get(OLD_KEY)).toBe('[[{"recipes":');
    expect(browser.indexedDb.writes).toBe(0);
  });

  it('still shows the old recipes when the browser refuses IndexedDB', async () => {
    const ids = await saveOldEntry();
    browser.indexedDb.openError = 'SecurityError';
    const tab = await startTab();
    expect(tab.statuses).toEqual(['refused']);
    expect(listRecipeIds(tab.store).sort()).toEqual(ids);
    expect(browser.oldStorage.size).toBe(1);
  });
});

describe('a browser that stops answering', () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask'] }));
  afterEach(() => jest.useRealTimers());

  it('counts a stuck save as failed, and a retry really writes', async () => {
    const tab = await startTab();
    const removePhoto = jest.fn();
    browser.indexedDb.stuckWrites = true;
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    removePhotoOnceSaved('photo:a', tab.store, tab.storage.whenSaved, removePhoto);
    await settle();
    expect(tab.statuses).toEqual(['ok']);
    jest.advanceTimersByTime(SAVE_LIMIT_MS);
    await settle();
    expect(tab.statuses).toEqual(['ok', 'saveFailed']);
    expect(removePhoto).not.toHaveBeenCalled();

    browser.indexedDb.stuckWrites = false; // The first one stays stuck.
    await expect(tab.storage.save()).resolves.toBe(true);
    expect(tab.statuses.at(-1)).toBe('ok');
    expect(removePhoto).toHaveBeenCalledTimes(1);
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });

  it('ignores a save given up on that ends late', async () => {
    const tab = await startTab();
    browser.indexedDb.stuckWrites = true;
    browser.indexedDb.ignoresAbort = true;
    const deps = testDeps();
    const deleted = addRecipe(tab.store, pastaInput(), deps);
    await settle();
    jest.advanceTimersByTime(SAVE_LIMIT_MS);
    await settle();
    browser.indexedDb.stuckWrites = false;
    deleteRecipe(tab.store, deleted);
    const kept = addRecipe(tab.store, pastaInput(), deps);
    await settle();
    const statuses = [...tab.statuses];
    expect(statuses).toEqual(['ok', 'saveFailed', 'ok']);
    const { writes } = browser.indexedDb;

    browser.indexedDb.release();
    await settle();
    expect(tab.statuses).toEqual(statuses);
    // The transaction ran, but found a version it didn't expect.
    expect(browser.indexedDb.writes).toBe(writes + 1);
    await expect(savedRecipeIds()).resolves.toEqual([kept]);
  });

  it('merges a late save that got in before the retry', async () => {
    const tab = await startTab();
    browser.indexedDb.stuckWrites = true;
    browser.indexedDb.ignoresAbort = true;
    const deps = testDeps();
    const first = addRecipe(tab.store, pastaInput(), deps);
    await settle();
    jest.advanceTimersByTime(SAVE_LIMIT_MS);
    await settle();
    expect(tab.statuses.at(-1)).toBe('saveFailed');
    browser.indexedDb.release();
    const second = addRecipe(tab.store, pastaInput(), deps);
    await settle();
    expect(tab.statuses.at(-1)).toBe('ok');
    expect((await savedRecipeIds()).sort()).toEqual([first, second].sort());
  });

  it('gives up on a stuck load, and then neither writes nor takes in what comes late', async () => {
    const saved = await startTab();
    const id = addRecipe(saved.store, pastaInput(), testDeps());
    await settle();
    saved.storage.close();
    const { writes } = browser.indexedDb;

    browser.indexedDb.stuckOpen = true;
    const tab = openTab();
    const starting = tab.storage.start(tab.prepare);
    await settle();
    jest.advanceTimersByTime(LOAD_LIMIT_MS);
    await starting;
    expect(tab.statuses).toEqual(['memoryOnly']);
    browser.indexedDb.release();
    addRecipe(tab.store, pastaInput(), depsOf('memory'));
    await expect(tab.storage.save()).resolves.toBe(false);
    await settle();
    expect(listRecipeIds(tab.store)).toEqual(['memory-id-1']);
    expect(browser.indexedDb.writes).toBe(writes);
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });
});
