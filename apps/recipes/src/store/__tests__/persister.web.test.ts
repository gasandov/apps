import { createLocalPersister } from 'tinybase/persisters/persister-browser/with-schemas';
import { createMergeableStore } from 'tinybase/with-schemas';

import { sampleRecipes } from '@/i18n/sample-recipes';
import { removePhotoOnceSaved } from '@/lib/photo-cleanup';
import { settle } from '@/test-utils/fake-indexed-db';

import { type AppStore, createAppStore } from '../create-store';
import { contentHash } from '../mergeable-content';
import { addDish } from '../menus';
import { moveOldSamples } from '../old-samples';
import { LOAD_LIMIT_MS, SAVE_LIMIT_MS } from '../persister.web';
import { addRecipeMessage } from '../recipe-chat';
import { addRecipe, deleteRecipe, getRecipe, listRecipeIds, toggleFavorite } from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import { addOldSamples, dishOf, pastaInput, SAMPLE_IDS, testDeps } from './helpers';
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
    browser.setVisible(true);
    await settle();
    expect(listRecipeIds(stale.store)).toEqual([id]);
  });

  it('leave hidden tabs alone until they are shown', async () => {
    const [hidden, other] = [await startTab(), await startTab()];
    browser.setVisible(false);
    const id = addRecipe(other.store, pastaInput(), testDeps());
    await settle();
    expect(listRecipeIds(hidden.store)).toEqual([]);
    browser.setVisible(true);
    await settle();
    expect(listRecipeIds(hidden.store)).toEqual([id]);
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

describe('sample recipes in two tabs', () => {
  const prepareIn = (store: AppStore) => () => {
    addSampleRecipes(store);
    moveOldSamples(store);
  };

  /** Opens two tabs at the same time and checks that they agree with each other and with a reload. */
  async function openTwoTabs() {
    const tabs = [openTab(), openTab()] as const;
    await Promise.all(tabs.map(({ store, storage }) => storage.start(prepareIn(store))));
    await settle();
    const [one, two] = tabs;
    expect(two.store.getMergeableContent()).toEqual(one.store.getMergeableContent());
    expect(two.store.getTables()).toEqual(one.store.getTables());
    const reloaded = openTab();
    await reloaded.storage.start(prepareIn(reloaded.store));
    expect(reloaded.store.getMergeableContent()).toEqual(one.store.getMergeableContent());
    expect(reloaded.store.getTables()).toEqual(one.store.getTables());
    return one.store;
  }

  it('are there once when both tabs open on the first launch', async () => {
    const store = await openTwoTabs();
    expect(listRecipeIds(store)).toEqual(SAMPLE_IDS);
    expect(SAMPLE_IDS.map((id) => getRecipe(store, id)?.steps)).toEqual(
      sampleRecipes.map(({ steps }) => steps),
    );
  });

  it('move from their old random ids once, with all that belongs to them', async () => {
    const old = openTab();
    await old.storage.start(() => {
      const [pasta = ''] = addOldSamples(old.store, sampleRecipes, depsOf('old'));
      toggleFavorite(old.store, pasta);
      addDish(old.store, dishOf(pasta));
      addRecipeMessage(old.store, pasta, { role: 'user', content: '¿Y sin ajo?' });
    });
    old.storage.close();
    const store = await openTwoTabs();
    expect(listRecipeIds(store)).toEqual(SAMPLE_IDS);
    expect(store.getRowIds('favorites')).toEqual([SAMPLE_IDS[0]]);
    expect(Object.values(store.getTable('menuItems'))).toMatchObject([{ recipeId: SAMPLE_IDS[0] }]);
    expect(Object.values(store.getTable('recipeMessages'))).toMatchObject([
      { recipeId: SAMPLE_IDS[0], content: '¿Y sin ajo?' },
    ]);
  });
});

describe('moving the old localStorage entry', () => {
  /** Saves recipes the way the app did before, and returns their ids. */
  async function saveOldEntry(tab = 'old'): Promise<string[]> {
    const store = createAppStore();
    const deps = depsOf(tab);
    addOldSamples(store, [pastaInput(), pastaInput()], deps);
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

  it('counts an entry it is not allowed to read as unreadable, not as missing', async () => {
    const ids = await saveOldEntry();
    browser.setLocalStorageBlocked(true);
    const tab = await startTab();
    expect(tab.statuses).toEqual(['memoryOnly']);
    expect(tab.prepare).not.toHaveBeenCalled();
    expect(browser.indexedDb.writes).toBe(0);
    browser.setLocalStorageBlocked(false);
    expect((await savedRecipeIds()).sort()).toEqual(ids);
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

describe('one failure that passes', () => {
  it('is retried without a notice', async () => {
    const tab = await startTab();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    browser.indexedDb.failingStarts = 1;
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    expect(tab.statuses).not.toContain('saveFailed');
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });

  it('is retried at launch, with the saved recipes in the end', async () => {
    const before = await startTab();
    const id = addRecipe(before.store, pastaInput(), testDeps());
    await settle();
    before.storage.close();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    browser.indexedDb.failingStarts = 1;
    const tab = await startTab();
    expect(tab.statuses).toEqual(['ok']);
    expect(listRecipeIds(tab.store)).toEqual([id]);
  });

  it('is not what a browser that refuses storage has, so that is not retried', async () => {
    browser.indexedDb.openError = 'SecurityError';
    const open = jest.spyOn(browser.indexedDb, 'open');
    expect((await startTab()).statuses).toEqual(['refused']);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is not what unreadable content is: it ends in memory only and is not overwritten', async () => {
    const records = browser.indexedDb.records(DB_NAME);
    records.set('version', 'v').set('content', '[[{"recipes":');
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const tab = await startTab();
    addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    expect(tab.statuses).toEqual(['memoryOnly']);
    expect(browser.indexedDb.writes).toBe(0);
    expect(browser.indexedDb.records(DB_NAME).get('content')).toBe('[[{"recipes":');
  });

  it('gives no notice in a tab with nothing unsaved, even if the retry fails too', async () => {
    const [idle, other] = [await startTab(), await startTab()];
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    addRecipe(other.store, pastaInput(), testDeps());
    await settle();
    browser.indexedDb.failingStarts = Infinity;
    await expect(idle.storage.save()).resolves.toBe(false);
    expect(idle.statuses).not.toContain('saveFailed');
    // With something to lose, there is a notice.
    idle.store.setValue('showDinner', true);
    await settle();
    expect(idle.statuses.at(-1)).toBe('saveFailed');
  });
});

describe('changes a closing tab had no time to save', () => {
  // The writes that stay stuck must not keep real time limits running.
  beforeEach(() => jest.useFakeTimers({ doNotFake: ['setImmediate', 'queueMicrotask', 'Date'] }));
  afterEach(() => jest.useRealTimers());

  /** Closes the tab in the middle of saving: the write never happens. */
  async function closeWhileSaving(...tabs: Awaited<ReturnType<typeof startTab>>[]) {
    browser.leavePages();
    tabs.forEach(({ storage }) => storage.close());
    await settle();
    browser.indexedDb.stuckWrites = false;
  }

  it('come back on the next launch, deletions included, and leave nothing behind', async () => {
    const tab = await startTab();
    const deps = testDeps();
    const [deleted, kept] = [
      addRecipe(tab.store, pastaInput(), deps),
      addRecipe(tab.store, pastaInput({ title: 'No cabe dos veces' }), deps),
    ];
    await settle();
    browser.indexedDb.stuckWrites = true;
    deleteRecipe(tab.store, deleted);
    const added = addRecipe(tab.store, pastaInput(), deps);
    await closeWhileSaving(tab);
    expect([...browser.oldStorage.values()].join()).not.toContain('No cabe dos veces');

    const next = await startTab();
    expect(listRecipeIds(next.store).sort()).toEqual([added, kept].sort());
    expect(contentHash(next.store)).toBe(contentHash(tab.store));
    expect(next.statuses).toEqual(['ok']);
    expect(browser.oldStorage.size).toBe(0);
    expect((await savedRecipeIds()).sort()).toEqual([added, kept].sort());
  });

  it('include a newer time stamp on a value that stays the same', async () => {
    const tab = await startTab();
    const id = addRecipe(tab.store, pastaInput({ title: 'Igual' }), testDeps());
    await settle();
    browser.indexedDb.stuckWrites = true;
    const other = createMergeableStore('other', () => Date.now() + 20_000);
    other.setCell('recipes', id, 'title', 'Igual');
    tab.store.applyMergeableChanges(other.getMergeableContent());
    await closeWhileSaving(tab);
    expect(contentHash((await startTab()).store)).toBe(contentHash(tab.store));
  });

  it('never undo something newer', async () => {
    const tab = await startTab();
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    browser.indexedDb.stuckWrites = true;
    tab.store.setCell('recipes', id, 'title', 'Vieja');
    await closeWhileSaving(tab);
    const [leftover] = [...browser.oldStorage];
    const next = await startTab();
    next.store.setCell('recipes', id, 'title', 'Nueva');
    await settle();
    next.storage.close();
    browser.oldStorage.set(...(leftover ?? ['', '']));

    const last = await startTab();
    expect(titleOf(last, id)).toBe('Nueva');
    expect(browser.oldStorage.size).toBe(0);
  });

  it('are all kept when two tabs close together', async () => {
    const [one, two] = [await startTab(), await startTab()];
    browser.indexedDb.stuckWrites = true;
    const ids = [
      addRecipe(one.store, pastaInput(), depsOf('one')),
      addRecipe(two.store, pastaInput(), depsOf('two')),
    ];
    await closeWhileSaving(one, two);
    expect(browser.oldStorage.size).toBe(2);
    expect((await savedRecipeIds()).sort()).toEqual(ids);
    expect(browser.oldStorage.size).toBe(0);
  });

  it('are cleaned up by the same page if it comes back', async () => {
    const tab = await startTab();
    browser.indexedDb.stuckWrites = true;
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    browser.leavePages();
    browser.setVisible(false);
    expect(browser.oldStorage.size).toBe(1); // The second event had nothing to add.
    tab.store.setCell('recipes', id, 'title', 'Más nueva');
    browser.leavePages();
    expect(browser.oldStorage.size).toBe(1); // Replaced by the newer copy.
    browser.indexedDb.release();
    browser.setVisible(true);
    await settle();
    expect(browser.oldStorage.size).toBe(0);
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });

  it('can be taken by another open tab while their own is only hidden', async () => {
    const [hidden, other] = [await startTab(), await startTab()];
    browser.indexedDb.stuckWrites = true;
    const id = addRecipe(hidden.store, pastaInput(), testDeps());
    await settle();
    browser.leavePages();
    browser.indexedDb.stuckWrites = false; // Only the hidden tab's write stays stuck.
    await expect(other.storage.save()).resolves.toBe(true);
    expect(listRecipeIds(other.store)).toEqual([id]);
    expect(browser.oldStorage.size).toBe(0);
    hidden.store.setCell('recipes', id, 'title', 'Después');
    browser.leavePages();
    hidden.storage.close();
    const next = await startTab();
    expect(titleOf(next, id)).toBe('Después');
  });

  it('do not pile up while saving keeps failing, and nothing is lost', async () => {
    const old = createAppStore();
    addRecipe(old, pastaInput(), depsOf('old'));
    const oldEntry = JSON.stringify(old.getMergeableContent());
    browser.oldStorage.set(OLD_KEY, oldEntry);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    browser.indexedDb.diskFull = true;
    const ids = ['old-id-1'];
    for (const session of ['a', 'b', 'c', 'd']) {
      const tab = await startTab();
      ids.push(addRecipe(tab.store, pastaInput(), depsOf(session)));
      await settle();
      await closeWhileSaving(tab);
      // One copy with everything, and the old entry as it was.
      expect(browser.oldStorage.size).toBe(2);
      expect(browser.oldStorage.get(OLD_KEY)).toBe(oldEntry);
    }
    browser.indexedDb.diskFull = false;
    expect((await savedRecipeIds()).sort()).toEqual(ids.sort());
    expect(browser.oldStorage.size).toBe(0);
  });

  it('stay when the new copy does not fit, or if this tab has not merged them', async () => {
    const [closing, open] = [await startTab(), await startTab()];
    browser.indexedDb.diskFull = true;
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    addRecipe(closing.store, pastaInput(), depsOf('closing'));
    await settle();
    await closeWhileSaving(closing);
    const [[merged] = ['']] = [...browser.oldStorage];
    await open.storage.save(); // Merges that copy, but can't save it.
    expect(listRecipeIds(open.store)).toEqual(['closing-id-1']);
    const notMerged = 'recipes-unsaved:not-merged';
    browser.oldStorage.set(notMerged, browser.oldStorage.get(merged) ?? '');

    browser.setLocalStorageFull(true);
    browser.leavePages();
    expect([...browser.oldStorage.keys()]).toEqual([merged, notMerged]);
    browser.setLocalStorageFull(false);
    browser.leavePages();
    expect(browser.oldStorage.has(merged)).toBe(false);
    expect(browser.oldStorage.has(notMerged)).toBe(true);
    expect(browser.oldStorage.size).toBe(2);
  });

  it('are taken at once if they arrive when the next tab is already open', async () => {
    const closing = await startTab();
    browser.indexedDb.stuckWrites = true;
    const id = addRecipe(closing.store, pastaInput(), testDeps());
    await closeWhileSaving(closing);
    const [[key, text] = ['', '']] = [...browser.oldStorage];
    browser.oldStorage.clear();
    const next = await startTab();
    expect(listRecipeIds(next.store)).toEqual([]);
    browser.writeFromOtherTab(key, text);
    await settle();
    expect(listRecipeIds(next.store)).toEqual([id]);
    expect(browser.oldStorage.size).toBe(0);
  });

  it('are not written when everything is saved, or when they do not fit', async () => {
    const tab = await startTab();
    browser.leavePages();
    expect(browser.oldStorage.size).toBe(0);
    browser.setLocalStorageFull(true);
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    browser.leavePages();
    await settle();
    expect(browser.oldStorage.size).toBe(0);
    await expect(savedRecipeIds()).resolves.toEqual([id]);
  });

  it('do not stop the app if they cannot be read, and are left alone', async () => {
    browser.oldStorage.set('recipes-unsaved:x', '[[{"recipes":');
    const tab = await startTab();
    const id = addRecipe(tab.store, pastaInput(), testDeps());
    await settle();
    expect(tab.statuses.at(-1)).toBe('ok');
    expect(browser.oldStorage.get('recipes-unsaved:x')).toBe('[[{"recipes":');
    await expect(savedRecipeIds()).resolves.toEqual([id]);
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

  it('gives up on a load whose retry gets stuck, within the same limit', async () => {
    browser.indexedDb.failingStarts = 1;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
      browser.indexedDb.stuckOpen = true;
    });
    const tab = openTab();
    const starting = tab.storage.start(tab.prepare);
    await settle();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(tab.statuses).toEqual([]);
    jest.advanceTimersByTime(LOAD_LIMIT_MS);
    await starting;
    expect(tab.statuses).toEqual(['memoryOnly']);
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
