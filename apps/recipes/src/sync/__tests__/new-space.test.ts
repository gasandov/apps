import { backupOf, fakePhotos, openBackup } from '@/lib/backup/__tests__/backup-helpers';
import { applyRestore } from '@/lib/backup/apply-restore';
import { orphansIn, pastaInput } from '@/store/__tests__/helpers';
import { timeOf } from '@/store/change-times';
import { type AppStore, createAppStore } from '@/store/create-store';
import { createDeletionKeeper } from '@/store/keep-deletions';
import { applyStamped } from '@/store/mergeable-stamps';
import { deleteMarkedRecipes } from '@/store/deletion-rule';
import { moveToRecentlyDeleted } from '@/store/recently-deleted';
import { addRecipe, getRecipe, updateRecipe } from '@/store/recipes';

import { createFakeApp, createFakeRoom, type FakeApp, type FakeRoom } from './fake-room';

/** What a device keeps out of a new space (`held-back.ts`) must look like nothing to the connection. */

jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 11, 25, 10);
const SYNCED = {
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
};

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

let room: FakeRoom;
let apps: FakeApp[];

beforeEach(() => {
  jest.useFakeTimers({ now: START - HOUR });
  room = createFakeRoom();
  apps = [];
});

afterEach(async () => {
  apps.forEach(({ connection }) => connection.stop());
  await pass(MINUTE);
  jest.useRealTimers();
});

function open(options: Parameters<typeof createFakeApp>[1]): FakeApp {
  jest.setSystemTime(Math.max(Date.now(), START + SECOND));
  const app = createFakeApp(room, { joined: false, spaceCreatedAt: START, ...options });
  apps.push(app);
  return app;
}

function deleteForGood(store: AppStore, id: string) {
  moveToRecentlyDeleted(store, id);
  applyStamped(store, deleteMarkedRecipes(store, [id]));
}

/**
 * What a device has from before the space: recipes, some of them deleted. Make all of them before
 * the first `open`, as time only goes forward.
 */
function contentBefore(more: (store: AppStore) => void = () => undefined) {
  const store = createAppStore();
  const ids = Array.from({ length: 5 }, (_, index) =>
    addRecipe(store, pastaInput({ title: `Receta ${index}` })),
  );
  more(store);
  jest.setSystemTime(Date.now() + MINUTE);
  ids.slice(0, 3).forEach((id) => deleteForGood(store, id));
  return store.getMergeableContent();
}
const fillWith = (content: ReturnType<typeof contentBefore>) => (store: AppStore) => {
  store.setMergeableContent(content);
};
/** How many rows the room has, deleted ones included. */
const inRoom = (tableId = 'recipes') => {
  const [tables] = room.store.getMergeableTableDiff({});
  return Object.keys(tables[0][tableId]?.[0] ?? {}).length;
};
const STEPS = pastaInput().steps.length;
const messages = () =>
  room.sockets.reduce((sum, { sent, received }) => sum + sent.length + received.length, 0);

it('ends the first sync and goes quiet, also after opening again', async () => {
  const app = open({ fill: fillWith(contentBefore()) });
  const upToDate = jest.fn((isStillUpToDate: () => boolean) => isStillUpToDate());
  await pass(10 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  expect(app.joined).toBe(true);
  expect(inRoom()).toBe(5);
  expect(inRoom('recipeSteps')).toBe(2 * STEPS);

  Object.assign(app.options, { onUpToDate: upToDate });
  app.reopen();
  await pass(10 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  // The 30 days of a deleted recipe only end after this one (D7).
  expect(upToDate).toHaveReturnedWith(true);
  const before = messages();
  await pass(HOUR);
  expect(messages() - before).toBeLessThanOrEqual(2 * 121); // Pings and their answers.
  expect(app.tickets).toBe(2);
  expect(inRoom('recipeSteps')).toBe(2 * STEPS);
});

it('sends everything to a server that does not say when the space was created', async () => {
  const app = open({ fill: fillWith(contentBefore()), spaceCreatedAt: undefined });
  await pass(10 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  expect(inRoom('recipeSteps')).toBe(5 * STEPS);
});

// With a relay that is filled before it connects, as a first sync never makes a tie.
it('still holds them back in the relay that starts empty after a tie', async () => {
  const time = timeOf(1_000);
  const [una, otra] = ['Una', 'Otra'].map((title) =>
    contentBefore((store) =>
      applyStamped(store, {
        recipes: { tied: { createdAt: [1, time], title: [title, time], updatedAt: [1, time] } },
      }),
    ),
  );
  open({ joined: true, fill: fillWith(una) });
  await pass(MINUTE);
  const two = open({ joined: true, fill: fillWith(otra) });
  await pass(3 * MINUTE);
  const late = addRecipe(two.store, pastaInput({ title: 'Nueva' }));
  await pass(10 * SECOND);
  expect(two.connection.getState()).toEqual(SYNCED);
  expect(two.tickets).toBe(2);
  expect(room.store.hasRow('recipes', late)).toBe(true);
  expect(inRoom('recipeSteps')).toBe((2 + 2 + 1) * STEPS);
});

it('names a recipe edited on a device that did not know that it was deleted', async () => {
  let id = '';
  let old: ReturnType<typeof contentBefore> | undefined;
  const now = contentBefore((store) => {
    id = addRecipe(store, pastaInput({ title: 'Vieja' }));
    old = store.getMergeableContent();
    deleteForGood(store, id);
  });
  const one = open({ fill: fillWith(now) });
  await pass(10 * SECOND);
  expect(inRoom('recipeSteps')).toBe(2 * STEPS);
  const two = open({
    fill(store) {
      store.setMergeableContent(old ?? now);
      updateRecipe(store, id, pastaInput({ title: 'Editada' }));
    },
  });
  await pass(10 * SECOND);
  expect(two.store.hasRow('recipes', id)).toBe(false);
  expect(two.lost).toEqual([{ id, title: 'Editada' }]);
  expect(one.lost).toEqual([]);
  expect([one, two].map(({ connection }) => connection.getState())).toEqual([SYNCED, SYNCED]);
});

describe('while the one that knows of the deletions is away', () => {
  const DAY = 24 * HOUR;
  const titles = ({ store }: FakeApp) =>
    store
      .getRowIds('recipes')
      .map((id) => store.getCell('recipes', id, 'title'))
      .sort();
  const stepsOf = ({ store }: FakeApp, id: string) => getRecipe(store, id)?.steps;

  /** Two recipes, and what a device that knows them had before `change`. */
  function twoRecipes() {
    const store = createAppStore();
    const steps = ['a', 'b', 'c'];
    const [soup, mole] = ['Sopa', 'Mole'].map((title) =>
      addRecipe(store, pastaInput({ title, steps })),
    );
    const old = store.getMergeableContent();
    jest.setSystemTime(Date.now() + MINUTE);
    return { store, old, soup: soup ?? '', mole: mole ?? '' };
  }
  /** Creates the space with this device, which then closes. */
  async function createSpace(store: AppStore) {
    const app = open({ fill: fillWith(store.getMergeableContent()) });
    await pass(MINUTE);
    app.connection.stop();
    return app;
  }

  it('keeps a recipe that comes back from a backup', async () => {
    const { store, mole } = twoRecipes();
    const backup = await openBackup(await backupOf(store));
    deleteForGood(store, mole);
    const knows = await createSpace(store);
    const other = open({});
    await pass(MINUTE);
    expect(titles(other)).toEqual(['Sopa']);
    const { restorePhoto, removePhoto } = fakePhotos();
    const { merge } = createDeletionKeeper(other.store);
    await applyRestore({
      store: other.store,
      backup,
      restorePhoto,
      removePhoto,
      storage: { merge, save: async () => true, whenSaved: (action) => action() },
    });
    await pass(DAY);
    expect(titles(other)).toEqual(['Mole', 'Sopa']);

    knows.reopen();
    await pass(MINUTE);
    for (const app of [knows, other]) {
      expect(titles(app)).toEqual(['Mole', 'Sopa']);
      const restored = app.store.getRowIds('recipes').find((id) => id.startsWith('restored-'));
      expect(stepsOf(app, restored ?? '')).toEqual(['a', 'b', 'c']);
      expect(orphansIn(app.store)).toEqual([]);
      expect(app.lost).toEqual([]);
    }
  });

  it('keeps the steps written where an edit had taken some away', async () => {
    const { store, old, soup } = twoRecipes();
    updateRecipe(store, soup, pastaInput({ title: 'Sopa', steps: ['solo uno'] }));
    const knows = await createSpace(store);
    const late = open({ fill: fillWith(old) });
    await pass(MINUTE);
    expect(stepsOf(late, soup)).toEqual(['solo uno']);
    const steps = ['nuevo 1', 'nuevo 2', 'nuevo 3'];
    updateRecipe(late.store, soup, pastaInput({ title: 'Sopa', steps }));
    await pass(DAY);

    knows.reopen();
    await pass(MINUTE);
    expect([knows, late].map((app) => stepsOf(app, soup))).toEqual([steps, steps]);
  });

  it('never shows a deleted recipe again for people to go on using it', async () => {
    const { store, old, mole } = twoRecipes();
    deleteForGood(store, mole);
    await createSpace(store);
    const late = open({ fill: fillWith(old) });
    await pass(MINUTE);
    const newest = open({});
    await pass(MINUTE);
    expect([late, newest].map(titles)).toEqual([['Sopa'], ['Sopa']]);
    expect(orphansIn(late.store)).toEqual([]);
  });
});
