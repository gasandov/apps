import { createLocalPersister } from 'tinybase/persisters/persister-browser/with-schemas';
import { createMergeableStore } from 'tinybase/with-schemas';

import { installGlobals } from '@/test-utils/fake-indexed-db';

import { createAppStore } from '../create-store';
import { contentCovers, contentHash, exportContent, mergeContent } from '../mergeable-content';
import { addRecipe, deleteRecipe, listRecipeIds } from '../recipes';
import { pastaInput, testDeps } from './helpers';

async function textOf(store: ReturnType<typeof createAppStore>) {
  return (await exportContent(store)).text;
}

describe('exportContent and mergeContent', () => {
  it('copy everything, deletions included, and end with the same hash', async () => {
    const store = createAppStore();
    const deps = testDeps();
    const kept = addRecipe(store, pastaInput({ title: 'Piñata' }), deps);
    deleteRecipe(store, addRecipe(store, pastaInput(), deps));
    const { text, hash } = await exportContent(store);

    const copy = createAppStore();
    await expect(mergeContent(copy, text)).resolves.toBe(hash);
    expect(contentHash(copy)).toBe(hash);
    expect(copy.getMergeableContent()).toEqual(store.getMergeableContent());
    expect(listRecipeIds(copy)).toEqual([kept]);
  });

  it('merge both sides, and reach the same hash from either one', async () => {
    const [one, two] = [createAppStore(), createAppStore()];
    addRecipe(one, pastaInput({ title: 'Uno' }), { ...testDeps(), newId: () => 'one' });
    addRecipe(two, pastaInput({ title: 'Dos' }), { ...testDeps(), newId: () => 'two' });
    const [textOne, textTwo] = [await textOf(one), await textOf(two)];
    await mergeContent(one, textTwo);
    await mergeContent(two, textOne);
    expect(listRecipeIds(one)).toHaveLength(2);
    expect(contentHash(one)).toBe(contentHash(two));
  });

  it('keep what the store already had, even a single setting', async () => {
    const saved = createAppStore();
    addRecipe(saved, pastaInput(), testDeps());
    const store = createAppStore();
    store.setValue('showDinner', true);
    await mergeContent(store, await textOf(saved));
    expect(store.getValue('showDinner')).toBe(true);
    expect(listRecipeIds(store)).toHaveLength(1);
  });

  it.each([false, true])('keep recipes stamped in the future (merging: %s)', async (merging) => {
    const nextYear = () => Date.now() + 365 * 24 * 3600 * 1000;
    const ahead = createMergeableStore('ahead', nextYear);
    ahead.setCell('recipes', 'a', 'title', 'Del futuro');
    const store = createAppStore();
    if (merging) {
      store.setValue('showDinner', true);
    }
    await mergeContent(store, JSON.stringify(ahead.getMergeableContent()));
    expect(store.getCell('recipes', 'a', 'title')).toBe('Del futuro');
  });

  it('read what the localStorage persister wrote', async () => {
    let entry = '';
    const restore = installGlobals({
      localStorage: { setItem: (_key: string, text: string) => (entry = text) },
    });
    const store = createAppStore();
    deleteRecipe(store, addRecipe(store, pastaInput(), testDeps()));
    await createLocalPersister(store, 'recipes').save();
    restore();
    const copy = createAppStore();
    await mergeContent(copy, entry);
    expect(contentHash(copy)).toBe(contentHash(store));
  });

  it.each([
    '',
    '[[{"recipes":',
    'null',
    '[{},{}]',
    '[[{},"",0]]',
    '[[{"recipes":[{"a":[{"title":["x","bad time",1]},"",0]},"",0]},"",0],[{},"",0]]',
  ])('reject %j and change nothing', async (text) => {
    const store = createAppStore();
    addRecipe(store, pastaInput(), testDeps());
    const hash = contentHash(store);
    await expect(mergeContent(store, text)).rejects.toBeDefined();
    expect(contentHash(store)).toBe(hash);
  });
});

describe('contentCovers', () => {
  it('is true for the same content and for newer content', async () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput(), testDeps());
    const old = await textOf(store);
    expect(contentCovers(old, old)).toBe(true);
    store.setCell('recipes', id, 'title', 'Otro título');
    const newer = await textOf(store);
    expect(contentCovers(newer, old)).toBe(true);
    expect(contentCovers(old, newer)).toBe(false);
    deleteRecipe(store, id);
    const deleted = await textOf(store);
    expect(contentCovers(deleted, newer)).toBe(true);
    expect(contentCovers(newer, deleted)).toBe(false); // The deletion would be lost.
  });

  it('is false when a recipe or a setting is missing', async () => {
    const store = createAppStore();
    const empty = await textOf(store);
    store.setValue('showDinner', true);
    const withSetting = await textOf(store);
    expect(contentCovers(empty, withSetting)).toBe(false);
    addRecipe(store, pastaInput(), testDeps());
    expect(contentCovers(withSetting, await textOf(store))).toBe(false);
  });
});
