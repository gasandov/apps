import { updateRecipeAndPhoto, removePhotoOnceSaved } from '@/lib/photo-cleanup';
import { settle } from '@/test-utils/fake-indexed-db';

import * as deletionRule from '../deletion-rule';
import { addExtraItem, removeExtraItem } from '../grocery';
import { contentHash, exportContent, mergeContent } from '../mergeable-content';
import { addDish, removeDish, setMealOut, updateDish } from '../menus';
import { createStorageBackend } from '../persister.web';
import { addRecipeMessage } from '../recipe-chat';
import { addRecipe, deleteRecipe, listRecipeIds, toggleFavorite, updateRecipe } from '../recipes';
import type { CreateStorageBackend } from '../storage-backend';
import { createTinyBaseBackend } from '../tinybase-backend';
import { orphansIn, pastaInput, randomFrom } from './helpers';
import { createFakeBrowser, openTab, startTab } from './web-storage-helpers';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('../deletion-rule', () => ({
  __esModule: true,
  ...jest.requireActual<typeof deletionRule>('../deletion-rule'),
}));

const WEEK = '2026-12-21';

let browser: ReturnType<typeof createFakeBrowser>;
let time = 0;

type Tab = Awaited<ReturnType<typeof startTab>>;

beforeEach(() => {
  browser = createFakeBrowser();
  time = 1_790_000_000_000;
  // Before any store exists. Each reading is later, so no two changes tie.
  jest.spyOn(Date, 'now').mockImplementation(() => ++time);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  browser.restore();
  jest.restoreAllMocks();
});

async function startTabWith(createBackend: CreateStorageBackend): Promise<Tab> {
  const tab = openTab(createBackend);
  await tab.storage.start(tab.prepare);
  return tab;
}

/** A tab with the app as it was before the rule. */
const startOldTab = () => startTabWith((store) => createStorageBackend(store, (merge) => merge()));

/** What the recipe screen does. */
function deleteInApp({ store, storage, removePhoto }: Tab, id: string) {
  const photoUri = store.getCell('recipes', id, 'photoUri') ?? '';
  deleteRecipe(store, id);
  removePhotoOnceSaved(photoUri, store, storage.whenSaved, removePhoto);
}

/** Two tabs with a saved recipe that miss each other's messages. */
async function twoTabs(startFirst = startTab) {
  const one = await startFirst();
  const id = addRecipe(one.store, pastaInput({ photoUri: 'photo:old' }));
  await settle();
  const two = await startTab();
  browser.setAsleep(true);
  return { one, two, id };
}

const removed = ({ removePhoto }: Tab) => [
  ...new Set(removePhoto.mock.calls.map(([photoUri]) => photoUri)),
];

describe('two tabs', () => {
  it.each(['deletion', 'edit'])('delete a recipe that one edits, %s first', async (first) => {
    const { one, two, id } = await twoTabs();
    const edit = () => updateRecipe(two.store, id, pastaInput({ photoUri: 'photo:new' }));
    if (first === 'edit') {
      edit();
    }
    deleteInApp(one, id);
    if (first === 'deletion') {
      edit();
    }
    await one.storage.save();
    await two.storage.save();
    await one.storage.save();
    for (const tab of [one, two, await startTab()]) {
      expect(tab.store.getTables()).toEqual({});
      expect(contentHash(tab.store)).toBe(contentHash(one.store));
      expect(tab.statuses.at(-1)).toBe('ok');
    }
    expect(removed(two)).toContain('photo:new');
  });

  it.each(['new', 'old'])(
    'agree if one is of the version before the rule (%s deletes)',
    async (deletes) => {
      const { one, two, id } = await twoTabs(startOldTab);
      const [deleter, editor] = deletes === 'old' ? [one, two] : [two, one];
      deleteRecipe(deleter.store, id);
      updateRecipe(editor.store, id, pastaInput({ title: 'Editada' }));
      for (const tab of [one, two, one, two]) {
        await tab.storage.save();
      }
      expect(contentHash(one.store)).toBe(contentHash(two.store));
      const { writes } = browser.indexedDb;
      for (const tab of [one, two, await startOldTab(), await startTab()]) {
        await tab.storage.save();
        expect(tab.store.getTables()).toEqual({});
      }
      expect(browser.indexedDb.writes).toBe(writes);
    },
  );
});

describe('photos of recipes deleted elsewhere', () => {
  it('are removed only once the deletion is saved', async () => {
    const { one, two, id } = await twoTabs();
    deleteInApp(one, id);
    await one.storage.save();
    updateRecipe(two.store, id, pastaInput({ photoUri: 'photo:new' }));
    const listener = two.store.addDidFinishTransactionListener(() => {
      browser.indexedDb.diskFull = true; // From when the deletion is merged.
    });
    await expect(two.storage.save()).resolves.toBe(false);
    two.store.delListener(listener);
    expect(two.store.getTables()).toEqual({});
    expect(removed(two)).toEqual([]);
    browser.indexedDb.diskFull = false;
    await two.storage.save();
    expect(removed(two)).toEqual(['photo:new']);
    two.removePhoto.mockClear();
    await two.storage.save();
    expect(removed(two)).toEqual([]);
  });

  it('are removed by the tab that deleted, if the one that added them has closed', async () => {
    const { one, two, id } = await twoTabs();
    updateRecipe(two.store, id, pastaInput({ photoUri: 'photo:new' }));
    await two.storage.save();
    two.storage.close();
    deleteInApp(one, id); // Newer than the photo, which this tab has never seen.
    await one.storage.save();
    expect(removed(one).sort()).toEqual(['photo:new', 'photo:old']);
  });

  it('are removed on the next launch if the tab that deleted closed before saving', async () => {
    const { one, id } = await twoTabs();
    browser.indexedDb.diskFull = true;
    deleteInApp(one, id);
    browser.leavePages();
    one.storage.close();
    await settle();
    browser.indexedDb.diskFull = false;
    const next = await startTab();
    expect(listRecipeIds(next.store)).toEqual([]);
    expect(removed(next)).toEqual(['photo:old']);
  });

  it('stay if another recipe uses them, in this tab or in the other', async () => {
    const { one, two, id } = await twoTabs();
    const here = addRecipe(two.store, pastaInput({ photoUri: 'photo:old' }));
    addRecipe(one.store, pastaInput({ photoUri: 'photo:new' }));
    updateRecipe(two.store, id, pastaInput({ photoUri: 'photo:new' }));
    deleteInApp(one, id);
    one.removePhoto.mockClear();
    await one.storage.save();
    one.removePhoto.mockClear(); // It didn't know yet that the other tab uses its old photo.
    await two.storage.save();
    await one.storage.save();
    expect(two.store.hasRow('recipes', here)).toBe(true);
    expect([...removed(one), ...removed(two)]).toEqual([]);
  });

  it('stay if the recipe is only missing, or was not deleted', async () => {
    const { one, two, id } = await twoTabs();
    updateRecipe(two.store, id, pastaInput({ photoUri: 'photo:new' }));
    addRecipe(one.store, pastaInput({ photoUri: 'photo:other' }));
    for (const tab of [one, two, one]) {
      await tab.storage.save();
    }
    expect([...removed(one), ...removed(two), ...removed(await startTab())]).toEqual([]);
  });
});

describe('when the rule fails', () => {
  it('the app still opens, shows the recipes and saves', async () => {
    const { one, two, id } = await twoTabs();
    jest.spyOn(deletionRule, 'checkDeletions').mockImplementation(() => {
      throw new Error('Test failure');
    });
    const kept = addRecipe(one.store, pastaInput());
    deleteRecipe(two.store, id);
    await one.storage.save();
    await expect(two.storage.save()).resolves.toBe(true);
    const next = await startTab();
    expect(next.prepare).toHaveBeenCalledTimes(1);
    expect(next.statuses).toEqual(['ok']);
    expect(listRecipeIds(next.store)).toEqual([kept]);
    const added = addRecipe(next.store, pastaInput());
    await expect(next.storage.save()).resolves.toBe(true);
    jest.mocked(deletionRule.checkDeletions).mockRestore();
    expect(listRecipeIds((await startTab()).store).sort()).toEqual([kept, added].sort());
  });
});

describe('on phones', () => {
  it('a half deleted recipe goes on launch, and its photo once that is saved', async () => {
    const { one, two, id } = await twoTabs();
    deleteRecipe(one.store, id);
    updateRecipe(two.store, id, pastaInput({ photoUri: 'photo:new' }));
    await mergeContent(one.store, exportContent(two.store).text);
    const { text } = exportContent(one.store);
    let saves = 0;
    const phone = openTab(
      createTinyBaseBackend({
        hasSavedData: () => true,
        createPersister: (store) => ({
          load: () => mergeContent(store, text),
          save: async () => {
            expect(phone.removePhoto).not.toHaveBeenCalled();
            saves++;
          },
          getStats: () => ({ saves }),
          destroy: async () => undefined,
        }),
      }),
    );
    await phone.storage.start(phone.prepare);
    expect(phone.store.getTables()).toEqual({});
    expect(removed(phone)).toEqual(['photo:new']);
  });
});

describe('random changes in three tabs', () => {
  const seeds = Array.from({ length: 25 }, (_seed, index) => index + 1);
  /** The cells that `deletion-rule.ts` trusts never to be written again. */
  const MARKERS = {
    recipes: 'createdAt',
    recipeIngredients: 'recipeId',
    recipeSteps: 'recipeId',
    favorites: 'createdAt',
    menus: 'weekStart',
    menuItems: 'menuId',
    mealsOut: 'menuId',
    groceryItems: 'menuId',
    recipeMessages: 'recipeId',
  };

  /** The time of the marker of every row that is there. */
  function markerTimes({ store }: Tab): Map<string, unknown> {
    const [[tables]] = store.getMergeableContent();
    const stamped = new Map(Object.entries(tables));
    return new Map(
      Object.entries(MARKERS).flatMap(([tableId, marker]) =>
        Object.entries(store.getTables())
          .filter(([id]) => id === tableId)
          .flatMap(([, rows]) => Object.keys(rows))
          .map((rowId): [string, unknown] => {
            const cells = new Map(Object.entries(stamped.get(tableId)?.[0][rowId]?.[0] ?? {}));
            return [`${tableId}/${rowId}`, cells.get(marker)?.[1]];
          }),
      ),
    );
  }

  it.each(seeds)('end the same everywhere, with every deletion kept (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const tabs = [await startTab(), await startTab(), await startTab()];
    const files = new Set<string>();
    const deleted = new Set<string>();
    let lastId = 0;
    const deps = { newId: () => `id-${++lastId}`, now: () => Date.now() };
    const useFiles = (tab: Tab) =>
      tab.removePhoto.mockImplementation((photoUri) => void files.delete(photoUri));
    tabs.forEach(useFiles);

    function change(tab: Tab) {
      const { store, storage, removePhoto } = tab;
      const pick = (ids: string[]) => ids[random(ids.length)] ?? '';
      const recipeId = pick(store.getRowIds('recipes'));
      const dishId = pick(store.getRowIds('menuItems'));
      const lineId = pick(store.getRowIds('groceryItems'));
      const text = `t${++lastId}`;
      const photoUri = `photo:${text}`;
      const place = { day: random(5), meal: 'lunch', course: text, servings: 2, days: 1 } as const;
      const input = pastaInput({
        title: text,
        photoUri,
        ingredients: pastaInput().ingredients.slice(random(3)),
        steps: Array.from({ length: random(4) }, (_step, index) => `${text}-${index}`),
      });
      const actions = [
        () => {
          files.add(photoUri);
          addRecipe(store, input, deps);
        },
        () => {
          if (recipeId !== '') {
            files.add(photoUri);
            updateRecipeAndPhoto(store, recipeId, input, {
              removePhoto: (uri) =>
                removePhotoOnceSaved(uri, store, storage.whenSaved, removePhoto),
            });
          }
        },
        () => {
          if (recipeId !== '') {
            deleted.add(recipeId);
            deleteInApp(tab, recipeId);
          }
        },
        () => toggleFavorite(store, recipeId, deps),
        () => recipeId !== '' && addDish(store, { ...place, weekStart: WEEK, recipeId }, deps),
        () => updateDish(store, dishId, place),
        () => removeDish(store, dishId),
        () => setMealOut(store, WEEK, random(5), 'lunch', random(2) === 0),
        () => addExtraItem(store, WEEK, { name: text }, deps),
        () => lineId !== '' && store.setCell('groceryItems', lineId, 'checked', random(2) === 0),
        () => removeExtraItem(store, lineId),
        () =>
          recipeId !== '' &&
          addRecipeMessage(store, recipeId, { role: 'user', content: text }, deps),
      ];
      const before = markerTimes(tab);
      actions[random(actions.length)]?.();
      for (const [row, stamp] of markerTimes(tab)) {
        expect(stamp).toBeTruthy();
        expect(stamp).toBe(before.get(row) ?? stamp);
      }
    }

    async function reopen(index: number) {
      const tab = tabs[index];
      if (random(2) === 0) {
        browser.leavePages(); // Closes with changes that aren't saved.
      } else {
        await tab?.storage.save();
      }
      tab?.storage.close();
      tabs[index] = await startTab();
      tabs.slice(index, index + 1).forEach(useFiles);
    }

    for (let round = 0; round < 6; round++) {
      browser.setAsleep(true);
      for (let count = 0; count < 12; count++) {
        tabs.slice(random(3)).slice(0, 1).forEach(change);
        if (random(4) === 0) {
          await settle();
        }
      }
      if (random(2) === 0) {
        await reopen(random(3));
      }
      browser.setAsleep(false);
      for (const tab of [...tabs, ...tabs]) {
        await tab.storage.save();
      }
      await settle();
      const all = [...tabs, await startTab()];
      all.at(-1)?.storage.close();
      for (const { store, statuses } of all) {
        expect(contentHash(store)).toBe(contentHash(tabs[0]?.store ?? store));
        expect(store.getTables()).toEqual(tabs[0]?.store.getTables());
        expect(orphansIn(store)).toEqual([]);
        expect(listRecipeIds(store).filter((id) => deleted.has(id))).toEqual([]);
        for (const recipe of Object.values(store.getTable('recipes'))) {
          expect(recipe.title).not.toBe('');
          expect(files).toContain(recipe.photoUri);
        }
        expect(statuses).not.toContain('saveFailed');
      }
    }
  });
});
