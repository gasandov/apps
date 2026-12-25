import { createMergeableStore } from 'tinybase';

import { sampleRecipes } from '@/i18n/sample-recipes';

import { addChatMessage } from '../chef-chat';
import { type AppStore, createAppStore } from '../create-store';
import { addExtraItem, removeExtraItem } from '../grocery';
import { exportContent, mergeContent } from '../mergeable-content';
import { addDish, removeDish, setMealOut, updateDish } from '../menus';
import { addRecipeMessage } from '../recipe-chat';
import {
  addRecipe,
  type Deps,
  deleteRecipe,
  getRecipe,
  isFavorite,
  listRecipeIds,
  type RecipeInput,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import {
  copyFromRelay,
  copyToRelay,
  createRelay,
  MOCK_ID_PREFIX,
  type Relay,
} from '../synced-data';
import { pastaInput, SAMPLE_IDS } from './helpers';

const WEEK = '2026-12-21';
const [PASTA, RED_RICE, RICE_PUDDING] = SAMPLE_IDS;

/** In every text that must stay on the device, to look for it later. */
const PRIVATE = 'PRIVATE';

/** One clock for all devices, so that whatever happens later has a newer time. */
let time = 0;
let lastId = 0;
const now = () => ++time;
const deps: Deps = { newId: () => `id-${++lastId}`, now };

beforeEach(() => {
  time = 1_700_000_000_000;
  lastId = 0;
});

type Device = { store: AppStore; relay: Relay };

function newDevice(): Device {
  return { store: createAppStore(undefined, now), relay: createRelay() };
}

/** Shares the clock, as the devices ignore changes from more than 5 minutes ahead of theirs. */
function newServer(): Relay {
  return createMergeableStore(undefined, now);
}

/** What the sync client will do: copy, exchange with the server, copy back. */
function sync(server: Relay, ...devices: Device[]) {
  for (const { store, relay } of devices) {
    copyToRelay(store, relay);
    relay.merge(server);
    copyFromRelay(relay, store);
  }
}

/** Syncs until every device has seen what the others did. */
function syncAll(server: Relay, ...devices: Device[]) {
  sync(server, ...devices, ...devices);
}

/** Closes and opens the app: only the saved store is left, and the relay starts empty. */
async function reopen(device: Device) {
  const store = createAppStore(undefined, now);
  await mergeContent(store, exportContent(device.store).text);
  device.store = store;
  device.relay = createRelay();
}

/** Two devices that already have the same recipe, and their server. */
function twoDevices(input: Partial<RecipeInput> = {}) {
  const [a, b, server] = [newDevice(), newDevice(), newServer()];
  const id = addRecipe(a.store, pastaInput(input), deps);
  syncAll(server, a, b);
  return { a, b, server, id };
}

const photoOf = ({ store }: Device, id: string) => store.getCell('recipes', id, 'photoUri');
const edit = (device: Device, id: string, changes: Partial<RecipeInput>) =>
  updateRecipe(device.store, id, pastaInput({ photoUri: photoOf(device, id), ...changes }), deps);

/** Same values and time stamps in all of them. */
function expectEqualContent(...relays: Relay[]) {
  const [first, ...others] = relays.map((relay) => relay.getMergeableContent());
  others.forEach((content) => expect(content).toEqual(first));
}

/** Nothing of the device in the whole content: ids, values, deleted things and their stamps. */
function expectNothingPrivate(...relays: Relay[]) {
  for (const relay of relays) {
    const text = JSON.stringify(relay.getMergeableContent());
    for (const secret of [
      PRIVATE,
      MOCK_ID_PREFIX,
      'photo',
      'chefMessages',
      'recipeMessages',
      'colorScheme',
      'sampleRecipesAdded',
      'storageNoticeDismissed',
    ]) {
      expect(text).not.toContain(secret);
    }
  }
}

/** Fills everything that stays on a device. */
function addPrivateData({ store }: Device, recipeId: string) {
  addChatMessage(store, { role: 'user', content: PRIVATE }, deps);
  addRecipeMessage(store, recipeId, { role: 'user', content: PRIVATE }, deps);
  store.setValue('colorScheme', 'dark');
  store.setValue('storageNoticeDismissed', true);
  let row = 0;
  const mockDeps = { newId: () => `${MOCK_ID_PREFIX}1-${row++}`, now };
  const mockId = addRecipe(store, pastaInput({ title: PRIVATE }), mockDeps);
  toggleFavorite(store, mockId, mockDeps);
  const deletedMock = addRecipe(store, pastaInput({ title: PRIVATE }), mockDeps);
  deleteRecipe(store, deletedMock);
  return mockId;
}

describe('what syncs', () => {
  it('copies recipes, favorites, the menu, the grocery list and the household settings', () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    toggleFavorite(a.store, id, deps);
    const placement = { day: 1, meal: 'dinner', course: 'Sopa', servings: 2, days: 2 } as const;
    addDish(a.store, { ...placement, weekStart: WEEK, recipeId: id }, deps);
    setMealOut(a.store, WEEK, 5, 'lunch', true);
    addExtraItem(a.store, WEEK, { name: 'servilletas' }, deps);
    a.store.setRow('ingredients', 'pasta', { name: 'pasta', storeSection: 'pantry' });
    a.store.setValue('showBreakfast', true);
    a.store.setValue('showDinner', true);
    a.store.setValue('pantryStaples', 'sal');
    syncAll(server, a, b);
    expect(b.store.getTables()).toEqual(a.store.getTables());
    expect(b.store.getTableIds().sort()).toEqual(
      [
        'favorites',
        'groceryItems',
        'ingredients',
        'mealsOut',
        'menuItems',
        'menus',
        'recipeIngredients',
        'recipeSteps',
        'recipes',
      ].sort(),
    );
    expect(b.store.getValues()).toEqual(a.store.getValues());
  });

  it('never lets photos, chats, the theme, flags or mocks into the relay, not even their stamps', () => {
    const { a, b, server, id } = twoDevices({ photoUri: `photo:${PRIVATE}` });
    addSampleRecipes(a.store);
    const mockId = addPrivateData(a, id);
    syncAll(server, a, b);
    expectNothingPrivate(a.relay, b.relay, server);
    // They are all still on the device, and only there.
    expect(photoOf(a, id)).toBe(`photo:${PRIVATE}`);
    expect(a.store.getRowCount('chefMessages')).toBe(1);
    expect(a.store.getRowCount('recipeMessages')).toBe(1);
    expect(a.store.hasRow('recipes', mockId)).toBe(true);
    expect(JSON.stringify(b.store.getMergeableContent())).not.toContain(PRIVATE);
    expect(b.store.getValue('colorScheme')).toBe('system');
    expect(b.store.getValue('sampleRecipesAdded')).toBe(false);
  });

  it('leaves out values with no time stamp, which are defaults of the schema', () => {
    const { store, relay } = newDevice();
    copyToRelay(store, relay);
    expect(relay.getMergeableContent()).toEqual(createRelay().getMergeableContent());
    store.setRow('menus', 'week', { weekStart: WEEK });
    copyToRelay(store, relay);
    expect(store.getCell('menus', 'week', 'generatedBy')).toBe('user');
    expect(relay.getTables()).toEqual({ menus: { week: { weekStart: WEEK } } });
  });

  it('keeps the original time stamps', () => {
    const { a, b, id } = twoDevices();
    const stampOf = (store: AppStore | Relay) =>
      store.getMergeableContent()[0][0].recipes?.[0][id]?.[0].title;
    expect(stampOf(a.store)?.[1]).toBeTruthy();
    expect(stampOf(a.relay)).toEqual(stampOf(a.store));
    expect(stampOf(b.store)).toEqual(stampOf(a.store));
  });
});

describe('what arrives from the server', () => {
  it('ignores photos, chats, the theme, flags and mocks', () => {
    const { a, server, id } = twoDevices({ photoUri: 'photo:mine' });
    server.setCell('recipes', id, 'photoUri', 'photo:other');
    server.setCell('recipes', `${MOCK_ID_PREFIX}1-0`, 'title', 'Mock');
    server.setRow('chefMessages', 'x', { content: 'Hola' });
    server.setRow('recipeMessages', 'x', { recipeId: id, content: 'Hola' });
    server.setValues({ colorScheme: 'dark', sampleRecipesAdded: true });
    const before = a.store.getMergeableContent();
    sync(server, a);
    expect(a.store.getMergeableContent()).toEqual(before);
  });

  it.each(['newTable', 'constructor', 'toString'])(
    'ignores a table and a value it does not know (%s), and still copies the rest',
    (unknownId) => {
      const { a, server, id } = twoDevices();
      server.setCell(unknownId, 'row', 'cell', 1);
      server.setValue(unknownId, 1);
      server.setCell('recipes', id, unknownId, 'x');
      server.setCell('recipes', id, 'title', 'Nuevo');
      sync(server, a);
      expect(getRecipe(a.store, id)?.title).toBe('Nuevo');
      const [[tables], [values]] = a.store.getMergeableContent();
      expect(Object.keys(tables)).not.toContain(unknownId);
      expect(Object.keys(values)).not.toContain(unknownId);
      expect(Object.keys(tables.recipes?.[0][id]?.[0] ?? {})).not.toContain(unknownId);
      // The relay keeps them, or it would never be equal to the server.
      expectEqualContent(a.relay, server);
    },
  );

  it('skips an object, which would make TinyBase refuse everything else', () => {
    const { a, server, id } = twoDevices();
    server.setCell('recipes', id, 'notes', { from: 'a newer version' });
    server.setCell('recipes', id, 'title', 'Nuevo');
    sync(server, a);
    expect(getRecipe(a.store, id)).toMatchObject({ title: 'Nuevo', notes: '' });
  });
});

describe('copying again', () => {
  it('changes nothing, on either side', () => {
    const { a, b, server, id } = twoDevices({ photoUri: 'photo:1' });
    addSampleRecipes(a.store);
    addPrivateData(a, id);
    const withNewPhoto = addRecipe(a.store, pastaInput(), deps);
    syncAll(server, a, b);
    [id, withNewPhoto].forEach((deleted) => deleteRecipe(b.store, deleted));
    a.store.setCell('recipes', withNewPhoto, 'photoUri', 'photo:2');
    syncAll(server, a, b);
    const changed = jest.fn();
    const before = [a.store.getMergeableContent(), a.relay.getMergeableContent()];
    a.store.addDidFinishTransactionListener(changed);
    a.relay.addDidFinishTransactionListener(changed);
    copyToRelay(a.store, a.relay);
    copyFromRelay(a.relay, a.store);
    expect(changed).not.toHaveBeenCalled();
    expect([a.store.getMergeableContent(), a.relay.getMergeableContent()]).toEqual(before);
  });

  it('copies only the cell that changed', () => {
    const { a } = twoDevices();
    addRecipe(a.store, pastaInput(), deps);
    copyToRelay(a.store, a.relay);
    const [id = ''] = listRecipeIds(a.store);
    const cells: unknown[] = [];
    a.relay.addCellListener(null, null, null, (_relay, ...cell) => cells.push(cell.slice(0, 3)));
    a.store.setCell('recipes', id, 'title', 'Otro');
    copyToRelay(a.store, a.relay);
    expect(cells).toEqual([['recipes', id, 'title']]);
  });

  it('keeps out changes from more than 5 minutes ahead, which stay on the device', () => {
    const { store, relay } = newDevice();
    time = Date.now() + 10 * 60_000;
    const id = addRecipe(store, pastaInput(), deps);
    copyToRelay(store, relay);
    expect(relay.getTables()).toEqual({});
    expect(getRecipe(store, id)).toBeDefined();
  });
});

describe('photos', () => {
  it('stay on their device when the other one edits the recipe', async () => {
    const { a, b, server, id } = twoDevices({ photoUri: 'photo:a' });
    expect(photoOf(b, id)).toBe('');
    edit(b, id, { title: 'Editada en B' });
    syncAll(server, a, b);
    expect(getRecipe(a.store, id)).toMatchObject({ title: 'Editada en B', photoUri: 'photo:a' });
    await reopen(a);
    expect(photoOf(a, id)).toBe('photo:a');
  });

  it('can be different on each device', () => {
    const { a, b, server, id } = twoDevices({ photoUri: 'photo:a' });
    edit(b, id, { photoUri: 'photo:b' });
    syncAll(server, a, b);
    expect([photoOf(a, id), photoOf(b, id)]).toEqual(['photo:a', 'photo:b']);
    edit(b, id, { photoUri: '' });
    syncAll(server, a, b);
    expect([photoOf(a, id), photoOf(b, id)]).toEqual(['photo:a', '']);
  });
});

describe('deletions', () => {
  // A saved row comes back if the last of its cells wasn't deleted. The photo
  // is the last one when it was added to a recipe that came from the other device.
  it.each([
    ['made there', 'photo:a', 'a'],
    ['made there without a photo', '', 'a'],
    ['made on B, with a photo added there', 'photo:a', 'b'],
  ] as const)(
    'made on B keep a recipe %s deleted on A, after it reopens',
    async (_name, photo, maker) => {
      const [a, b, server] = [newDevice(), newDevice(), newServer()];
      const id = addRecipe((maker === 'a' ? a : b).store, pastaInput(), deps);
      syncAll(server, a, b);
      a.store.setCell('recipes', id, 'photoUri', photo);
      deleteRecipe(b.store, id);
      syncAll(server, a, b);
      expect(a.store.hasRow('recipes', id)).toBe(false);
      await reopen(a);
      expect(a.store.getTables()).toEqual({});
      syncAll(server, a, b);
      expect(b.store.getTables()).toEqual({});
    },
  );

  it('give the photo the time of the deletion', () => {
    const { a, b, server, id } = twoDevices({ photoUri: 'photo:a' });
    deleteRecipe(b.store, id);
    const cells = b.store.getMergeableContent()[0][0].recipes?.[0][id]?.[0] ?? {};
    const times = Object.entries(cells).flatMap(([cellId, stamp]) =>
      cellId === 'photoUri' ? [] : [stamp?.[1] ?? ''],
    );
    syncAll(server, a, b);
    const photo = a.store.getMergeableContent()[0][0].recipes?.[0][id]?.[0].photoUri;
    expect(photo?.slice(0, 2)).toEqual([undefined, times.sort().at(-1)]);
  });

  it('made on the device itself reach the other one without a word about the photo', async () => {
    const { a, b, server, id } = twoDevices({ photoUri: 'photo:a' });
    edit(b, id, { photoUri: 'photo:b' });
    syncAll(server, a, b);
    deleteRecipe(a.store, id);
    const before = a.store.getMergeableContent();
    syncAll(server, a, b);
    expect(a.store.getMergeableContent()).toEqual(before);
    await reopen(b);
    expect(b.store.getTables()).toEqual({});
    expectNothingPrivate(a.relay, b.relay, server);
  });

  // Not what should happen: the deletion should win (decision 0024). Task S4
  // owns that conflict, and changes this test.
  it('followed by a newer photo on A bring back an empty recipe there, once it reopens', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(b.store, pastaInput(), deps);
    syncAll(server, b, a);
    deleteRecipe(b.store, id);
    a.store.setCell('recipes', id, 'photoUri', 'photo:new');
    syncAll(server, a, b);
    expect(a.store.hasRow('recipes', id)).toBe(false);
    expect(b.store.hasRow('recipes', id)).toBe(false);
    await reopen(a);
    expect(a.store.getRow('recipes', id)).toMatchObject({ title: '', photoUri: 'photo:new' });
    // Nothing tells the other device, as photos don't sync.
    syncAll(server, a, b);
    expect(b.store.hasRow('recipes', id)).toBe(false);
  });

  it.each([
    ['A', 'B'],
    ['B', 'A'],
  ])('of favorites, dishes and grocery lines made on %s reach %s', async (from) => {
    const { a, b, server, id } = twoDevices();
    toggleFavorite(a.store, id, deps);
    const placement = { day: 0, meal: 'lunch', course: 'Sopa', servings: 4, days: 1 } as const;
    const dish = addDish(a.store, { ...placement, weekStart: WEEK, recipeId: id }, deps);
    const line = addExtraItem(a.store, WEEK, { name: 'servilletas' }, deps);
    setMealOut(a.store, WEEK, 3, 'lunch', true);
    syncAll(server, a, b);
    expect(b.store.getTables()).toEqual(a.store.getTables());

    const { store } = from === 'A' ? a : b;
    toggleFavorite(store, id, deps);
    removeDish(store, dish);
    removeExtraItem(store, line);
    setMealOut(store, WEEK, 3, 'lunch', false);
    syncAll(server, a, b);
    for (const device of [a, b]) {
      await reopen(device);
      expect(isFavorite(device.store, id)).toBe(false);
      expect(device.store.getRowCount('menuItems')).toBe(0);
      expect(device.store.getRowCount('groceryItems')).toBe(0);
      expect(device.store.getRowCount('mealsOut')).toBe(0);
      expect(listRecipeIds(device.store)).toEqual([id]);
    }
  });
});

describe('sample recipes on two devices', () => {
  function withSamples(): Device {
    const device = newDevice();
    addSampleRecipes(device.store);
    return device;
  }

  it('end as one copy of each', () => {
    const [a, b, server] = [withSamples(), withSamples(), newServer()];
    syncAll(server, a, b);
    expect(listRecipeIds(a.store)).toEqual(SAMPLE_IDS);
    expect(b.store.getTables()).toEqual(a.store.getTables());
    expect(a.store.getRowCount('recipeSteps')).toBe(
      sampleRecipes.flatMap(({ steps }) => steps).length,
    );
  });

  it.each(['the old', 'the new'])(
    'keep the edits and deletions made on one, when %s device syncs first',
    async (first) => {
      const [old, server] = [withSamples(), newServer()];
      edit(old, PASTA, { title: 'Mi pasta', steps: ['Solo un paso.'], photoUri: 'photo:1' });
      deleteRecipe(old.store, RED_RICE);
      const fresh = withSamples();
      syncAll(server, ...(first === 'the old' ? [old, fresh] : [fresh, old]));
      for (const device of [old, fresh]) {
        await reopen(device);
        expect(listRecipeIds(device.store)).toEqual([PASTA, RICE_PUDDING]);
        expect(getRecipe(device.store, PASTA)).toMatchObject({
          title: 'Mi pasta',
          steps: ['Solo un paso.'],
        });
      }
      expect([photoOf(old, PASTA), photoOf(fresh, PASTA)]).toEqual(['photo:1', '']);
    },
  );
});

it('merges what both devices did offline', () => {
  const { a, b, server, id } = twoDevices();
  a.store.setCell('recipes', id, 'title', 'De A');
  b.store.setCell('recipes', id, 'notes', 'De B');
  const [fromA, fromB] = [a, b].map(({ store }) => addRecipe(store, pastaInput(), deps));
  a.store.setValue('showDinner', true);
  b.store.setValue('pantryStaples', 'sal');
  syncAll(server, a, b);
  expectEqualContent(a.relay, b.relay, server);
  expect(b.store.getTables()).toEqual(a.store.getTables());
  expect(getRecipe(a.store, id)).toMatchObject({ title: 'De A', notes: 'De B' });
  expect(listRecipeIds(a.store).sort()).toEqual([id, fromA, fromB].sort());
  expect(a.store.getValues()).toMatchObject({ showDinner: true, pantryStaples: 'sal' });
});

/** Random numbers that are the same in each run, so that a failure can be repeated (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/**
 * Deleting on one device what the other one edits before they sync is a known
 * conflict, which task S4 settles. To leave it out, a device may only delete
 * what the other hasn't touched since the last sync, and may not touch what the
 * other deleted. A recipe counts as one thing with its favorite and dishes.
 * This also leaves out the same conflict in dishes, grocery lines, steps and
 * ingredients, which S4 must settle too.
 * Edits of the same thing on both devices are allowed.
 */
function createTurns() {
  const touched = new Map<string, Set<Device>>();
  const deleted = new Map<string, Device>();
  return {
    mayTouch(device: Device, id: string) {
      const allowed = (deleted.get(id) ?? device) === device;
      if (allowed) {
        touched.set(id, (touched.get(id) ?? new Set()).add(device));
      }
      return allowed;
    },
    mayDelete(device: Device, id: string) {
      const allowed =
        (deleted.get(id) ?? device) === device &&
        [...(touched.get(id) ?? [])].every((other) => other === device);
      if (allowed) {
        deleted.set(id, device);
      }
      return allowed;
    },
    reset() {
      touched.clear();
      deleted.clear();
    },
  };
}

describe('random edits and deletions on two devices', () => {
  const seeds = Array.from({ length: 20 }, (_seed, index) => index + 1);

  it.each(seeds)('end equal everywhere, with nothing private outside (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const turns = createTurns();
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const devices = [a, b];
    devices.forEach(({ store }) => addSampleRecipes(store));
    const done = new Map<string, number>();

    function step(device: Device) {
      const { store } = device;
      const pick = (ids: string[]) => ids[random(ids.length)] ?? '';
      const recipeId = pick(
        store.getRowIds('recipes').filter((id) => !id.startsWith(MOCK_ID_PREFIX)),
      );
      const dishId = pick(store.getRowIds('menuItems'));
      const dishRecipe = store.getCell('menuItems', dishId, 'recipeId') ?? '';
      const lineId = pick(store.getRowIds('groceryItems'));
      const text = `t${random(1000)}`;
      const placement = {
        day: random(5),
        meal: 'lunch',
        course: text,
        servings: 1 + random(8),
        days: 1 + random(2),
      } as const;
      const actions: Record<string, () => unknown> = {
        addRecipe: () =>
          addRecipe(store, pastaInput({ title: text, photoUri: `photo:${PRIVATE}` }), deps),
        // Always as many lines and steps, or an edit would also delete some.
        editRecipe: () =>
          turns.mayTouch(device, recipeId) &&
          updateRecipe(
            store,
            recipeId,
            {
              ...pastaInput({ title: text, photoUri: `photo:${PRIVATE}-${text}` }),
              ingredients: (getRecipe(store, recipeId)?.ingredients ?? []).map((line) => ({
                ...line,
                note: text,
              })),
              steps: (getRecipe(store, recipeId)?.steps ?? []).map(() => text),
            },
            deps,
          ),
        deleteRecipe: () => turns.mayDelete(device, recipeId) && deleteRecipe(store, recipeId),
        toggleFavorite: () =>
          turns.mayTouch(device, recipeId) && toggleFavorite(store, recipeId, deps),
        addDish: () =>
          turns.mayTouch(device, recipeId) &&
          addDish(store, { ...placement, weekStart: WEEK, recipeId }, deps),
        updateDish: () =>
          turns.mayTouch(device, dishRecipe) &&
          turns.mayTouch(device, dishId) &&
          updateDish(store, dishId, placement),
        removeDish: () =>
          turns.mayTouch(device, dishRecipe) &&
          turns.mayDelete(device, dishId) &&
          removeDish(store, dishId),
        addLine: () => addExtraItem(store, WEEK, { name: text }, deps),
        tickLine: () =>
          turns.mayTouch(device, lineId) &&
          store.setCell('groceryItems', lineId, 'checked', random(2) === 0),
        removeLine: () => turns.mayDelete(device, lineId) && removeExtraItem(store, lineId),
        settings: () => store.setValue('pantryStaples', text),
        dinner: () => store.setValue('showDinner', random(2) === 0),
        privateData: () => addPrivateData(device, recipeId),
      };
      const name = pick(Object.keys(actions));
      const needs = /Recipe$|Favorite$|addDish|private/.test(name) && name !== 'addRecipe';
      const missing =
        (needs && recipeId === '') ||
        (/(update|remove)Dish/.test(name) && dishId === '') ||
        (/(tick|remove)Line/.test(name) && lineId === '');
      if (!missing && actions[name]?.() !== false) {
        done.set(name, (done.get(name) ?? 0) + 1);
      }
    }

    for (let round = 0; round < 12; round++) {
      for (let count = 0; count < 15; count++) {
        step(devices[random(2)] ?? a);
      }
      if (random(3) === 0) {
        await reopen(devices[random(2)] ?? a);
      }
      syncAll(server, ...(random(2) === 0 ? [a, b] : [b, a]));
      turns.reset();
      expectEqualContent(a.relay, b.relay, server);
      expectNothingPrivate(a.relay, b.relay, server);
    }

    // What people see is equal too, now and after opening the app again.
    const synced = ({ store }: Device) => {
      const relay = createRelay();
      copyToRelay(store, relay);
      return relay;
    };
    for (const reopened of [false, true]) {
      if (reopened) {
        await reopen(a);
        await reopen(b);
      }
      expect(seenOn(a)).toEqual(seenOn(b));
      expectEqualContent(synced(a), synced(b), server);
    }
    expect(done.size).toBeGreaterThan(10);
  });
});

/** The tables that sync as the app shows them, without mocks and photos. */
function seenOn({ store }: Device) {
  const { chefMessages, recipeMessages, ...tables } = store.getTables();
  return Object.fromEntries(
    Object.entries(tables)
      .map(([tableId, rows]): [string, [string, object][]] => [
        tableId,
        Object.entries(rows)
          .filter(([rowId]) => !rowId.startsWith(MOCK_ID_PREFIX))
          .map(([rowId, row]) => [rowId, { ...row, photoUri: undefined }]),
      ])
      .filter(([, rows]) => rows.length > 0)
      .map(([tableId, rows]) => [tableId, Object.fromEntries(rows)]),
  );
}
