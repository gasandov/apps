import { backupOf, fakePhotos, openBackup } from '@/lib/backup/__tests__/backup-helpers';
import { applyRestore } from '@/lib/backup/apply-restore';
import { orphansIn, pastaInput, randomFrom } from '@/store/__tests__/helpers';
import { type AppStore, createAppStore } from '@/store/create-store';
import { deleteMarkedRecipes } from '@/store/deletion-rule';
import { addExtraItem } from '@/store/grocery';
import { createDeletionKeeper } from '@/store/keep-deletions';
import { applyStamped } from '@/store/mergeable-stamps';
import { addDish, removeDish } from '@/store/menus';
import { hasRecipe, moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { addRecipe, type Deps, toggleFavorite, updateRecipe } from '@/store/recipes';

import { createFakeApp, createFakeRoom, type FakeApp } from './fake-room';

/**
 * A household leaves a full space for a new one while its people go on using the app. What they
 * end up with must be the same as if everything went to the new space (decision 0032).
 */

jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));
jest.mock('@/lib/uuid', () => ({ newId: () => 'unused' }));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WEEK = '2026-12-21';

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

let apps: FakeApp[] = [];

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 25, 10) });
});
afterEach(async () => {
  apps.forEach(({ connection }) => connection.stop());
  apps = [];
  await pass(MINUTE);
  jest.useRealTimers();
});

/** What the people see: no ids of lines, as a restored one may get another, and no dates. */
function whatShows(store: AppStore) {
  // Two edits that met may leave two lines in the same place. Then their order is any.
  const linesOf = (tableId: 'recipeIngredients' | 'recipeSteps', id: string) =>
    Object.values(store.getTable(tableId))
      .filter(({ recipeId }) => recipeId === id)
      .map((line) => JSON.stringify(Object.entries(line).sort()))
      .sort();
  const recipes = store
    .getRowIds('recipes')
    .sort()
    .map((id) => [
      id,
      store.getCell('recipes', id, 'title'),
      hasRecipe(store, id),
      linesOf('recipeSteps', id),
      linesOf('recipeIngredients', id),
    ]);
  const dishes = Object.values(store.getTable('menuItems'))
    // One of a recipe that came back from a backup comes with it if nothing here says that it
    // was taken off, which only a device that has the deleted dish can tell.
    .filter(({ recipeId }) => !recipeId.startsWith('restored-'))
    .map(({ recipeId, day }) => `${recipeId} ${day}`)
    .sort();
  return {
    recipes,
    dishes,
    favorites: store.getRowIds('favorites').sort(),
    typed: store.getRowIds('groceryItems').sort(),
  };
}

/** Everything that happens is chosen by the seed and not by what syncs, which `holdsBack` changes. */
async function moveHousehold(seed: number, holdsBack: boolean) {
  const random = randomFrom(seed);
  let last = 0;
  const deps: Deps = { newId: () => `id-${++last}`, now: Date.now };
  const pick = <Item>(items: readonly [Item, ...Item[]]): Item =>
    items[random(items.length)] ?? items[0];
  const input = (title: string) =>
    pastaInput({
      title,
      steps: Array.from({ length: random(5) }, (_, step) => `${title}, paso ${step}`),
      ingredients: pastaInput().ingredients.slice(0, 1 + random(2)),
    });
  const counts = { deleted: 0, restored: 0, rewritten: 0 };

  const start = createAppStore();
  for (let count = 0; count < 5; count++) addRecipe(start, input(`R${count}`), deps);
  await pass(10);
  const backup = await openBackup(await backupOf(start));

  async function restore(store: AppStore) {
    const { restorePhoto, removePhoto } = fakePhotos();
    const { merge } = createDeletionKeeper(store);
    await applyRestore({
      store,
      backup,
      restorePhoto,
      removePhoto,
      storage: { merge, save: async () => true, whenSaved: (action) => action() },
    });
  }

  async function act(store: AppStore) {
    const [firstId, ...ids] = store.getRowIds('recipes').sort();
    const id = firstId === undefined ? undefined : pick([firstId, ...ids]);
    const what = random(100);
    if (id === undefined || what < 12) {
      addRecipe(store, input(`N${last}`), deps);
    } else if (what < 45) {
      counts.rewritten += updateRecipe(store, id, input(`E${last++}`), deps) ? 1 : 0;
    } else if (what < 65) {
      moveToRecentlyDeleted(store, id);
      await pass(10);
      applyStamped(store, deleteMarkedRecipes(store, [id]));
      counts.deleted++;
    } else if (what < 70) {
      moveToRecentlyDeleted(store, id);
    } else if (what < 74) {
      recoverRecipe(store, id);
    } else if (what < 80) {
      toggleFavorite(store, id, deps);
    } else if (what < 87) {
      const place = {
        day: random(7),
        meal: 'lunch',
        course: 'main',
        servings: 2,
        days: 1,
      } as const;
      if (hasRecipe(store, id)) addDish(store, { weekStart: WEEK, recipeId: id, ...place }, deps);
    } else if (what < 91) {
      removeDish(store, pick(['none', ...store.getRowIds('menuItems').sort()]));
    } else if (what < 94) {
      addExtraItem(store, WEEK, { name: `X${last}` }, deps);
    } else {
      await restore(store);
      counts.restored++;
    }
    await pass(1_000);
  }

  // In the old space, one of them is offline and then all of them are.
  const oldRoom = createFakeRoom();
  const connect = (room: typeof oldRoom, from?: AppStore, spaceCreatedAt?: number) => {
    const content = from?.getMergeableContent();
    const app = createFakeApp(room, {
      joined: false,
      ...(spaceCreatedAt !== undefined && { spaceCreatedAt }),
      fill: (store) => void (content && store.setMergeableContent(content)),
    });
    apps.push(app);
    return app;
  };
  const one = connect(oldRoom, start);
  await pass(MINUTE);
  const old = [one, connect(oldRoom), connect(oldRoom)] as const;
  await pass(MINUTE);
  pick(old).connection.stop();
  for (let step = 0; step < 12; step++) await act(pick(old).store);
  await pass(MINUTE);
  old.forEach(({ connection }) => connection.stop());
  for (let step = 0; step < 6; step++) await act(pick(old).store);
  await pass(DAY);

  // Each one joins the new space, does something there and may close until the end.
  const room = createFakeRoom();
  const created = holdsBack ? Date.now() : undefined;
  const from = random(3);
  const members: FakeApp[] = [];
  for (const { store } of [...old.slice(from), ...old.slice(0, from)]) {
    const joined = connect(room, store, created);
    members.push(joined);
    await pass(MINUTE);
    for (let step = 0; step < 3; step++) await act(pick([joined, ...members]).store);
    await pass(MINUTE);
    if (random(2) === 0) joined.connection.stop();
  }
  for (let round = 0; round < 2; round++) {
    for (const member of members) member.reopen();
    await pass(2 * MINUTE);
  }
  const newest = connect(room, undefined, created);
  await pass(2 * MINUTE);
  const shown = whatShows(newest.store);
  for (const { store, connection } of [newest, ...members]) {
    expect(connection.getState()).toMatchObject({ status: 'synced', isWorking: false });
    expect(orphansIn(store)).toEqual([]);
    expect(whatShows(store)).toEqual(shown);
  }
  apps.forEach(({ connection }) => connection.stop());
  await pass(MINUTE);
  const [tables] = room.store.getMergeableTableDiff({});
  const steps = Object.keys(tables[0].recipeSteps?.[0] ?? {}).length;
  return { shown, counts, steps };
}

it('ends the same as if everything went to the new space', async () => {
  const total = { deleted: 0, restored: 0, rewritten: 0 };
  let left = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const all = await moveHousehold(seed, false);
    const held = await moveHousehold(seed, true);
    expect({ seed, ...held, steps: 0 }).toEqual({ seed, ...all, steps: 0 });
    left += all.steps - held.steps;
    for (const what of ['deleted', 'restored', 'rewritten'] as const) {
      total[what] += held.counts[what];
    }
  }
  // It did try all of that, and something did stay out.
  expect(Object.values(total).every((count) => count > 10)).toBe(true);
  expect(left).toBeGreaterThan(20);
}, 60_000);
