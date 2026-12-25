import { sampleRecipes } from '@/i18n/sample-recipes';

import type { AppStore } from '../create-store';
import { addExtraItem, removeExtraItem } from '../grocery';
import { addDish, removeDish, setMealOut } from '../menus';
import {
  addRecipe,
  deleteRecipe,
  getRecipe,
  isFavorite,
  listRecipeIds,
  type RecipeInput,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { createRelay, type Relay } from '../relay';
import { addSampleRecipes } from '../sample-recipes';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { MOCK_ID_PREFIX } from '../synced-data';
import { orphansIn, pastaInput, randomFrom, SAMPLE_IDS } from './helpers';
import {
  addPrivateData,
  createRandomPerson,
  deps,
  type Device,
  expectEqualContent,
  expectNothingPrivate,
  finishDeletions,
  newDevice,
  newServer,
  now,
  PRIVATE,
  reopen,
  resetClock,
  seenOn,
  setTime,
  WEEK,
} from './sync-helpers';

const [PASTA, RED_RICE, RICE_PUDDING] = SAMPLE_IDS;

beforeEach(resetClock);

/** What the sync client will do: copy, exchange with the server, copy back, with deletions finished. */
function sync(server: Relay, ...devices: Device[]) {
  for (const { store, relay } of devices) {
    copyToRelay(store, relay);
    relay.merge(server);
    finishDeletions(relay);
    relay.merge(server);
    copyFromRelay(relay, store);
    finishDeletions(store);
  }
}

/** Syncs until every device has seen what the others did. */
function syncAll(server: Relay, ...devices: Device[]) {
  sync(server, ...devices, ...devices);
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

  it('writes nothing over what is newer on the other side', () => {
    const { a, b, server, id } = twoDevices();
    edit(b, id, { title: 'Nuevo' });
    sync(server, b);
    a.relay.merge(server);
    const changed = jest.fn();
    a.relay.addDidFinishTransactionListener(changed);
    copyToRelay(a.store, a.relay);
    expect(changed).not.toHaveBeenCalled();
    expect(a.relay.getCell('recipes', id, 'title')).toBe('Nuevo');
  });
});

describe('changes from too far ahead', () => {
  const MINUTE = 60_000;

  it('stay on the device, change nothing in the relay, and go once their time comes', () => {
    const { a, id } = twoDevices();
    const realTime = now();
    setTime(realTime + 10 * MINUTE);
    // The store looks at this clock, which moves each time, once before it writes.
    const early = now() + 2;
    a.store.setCell('recipes', id, 'title', 'Del futuro');
    addRecipe(a.store, pastaInput(), deps);
    a.store.setValue('showDinner', true);
    const before = a.relay.getMergeableContent();
    for (let count = 0; count < 3; count++) {
      expect(copyToRelay(a.store, a.relay, realTime)).toEqual({ heldUntil: early - 5 * MINUTE });
    }
    expect(a.relay.getMergeableContent()).toEqual(before);

    expect(copyToRelay(a.store, a.relay, early - 5 * MINUTE - 1).heldUntil).toBeDefined();
    expect(a.relay.getCell('recipes', id, 'title')).not.toBe('Del futuro');
    copyToRelay(a.store, a.relay, early - 5 * MINUTE);
    expect(a.relay.getCell('recipes', id, 'title')).toBe('Del futuro');

    expect(copyToRelay(a.store, a.relay, now())).toEqual({ heldUntil: undefined });
    expect(a.relay.getRowCount('recipes')).toBe(2);
    expect(a.relay.getValue('showDinner')).toBe(true);
  });

  it('hold back the whole of a new recipe, and only what changed in one already there', () => {
    const { store, relay } = newDevice();
    const realTime = now();
    const [known, renamed, relined] = [0, 1, 2].map(() => addRecipe(store, pastaInput(), deps));
    copyToRelay(store, relay, realTime);
    const other = createRelay();
    setTime(realTime + 10 * MINUTE);
    const change = (id = '', input: Partial<RecipeInput>) =>
      updateRecipe(store, id, pastaInput(input), deps);
    change(known, { title: 'Del futuro' });
    change(renamed, { title: 'Del futuro' });
    const [line] = pastaInput().ingredients;
    change(relined, { ingredients: line ? [{ ...line, ingredientName: 'fideo' }] : [] });
    const last = now();

    // The recipes are there already: they stay as they were.
    copyToRelay(store, relay, realTime);
    expect(relay.getCell('recipes', known ?? '', 'title')).toBe(pastaInput().title);

    // In an empty one, neither may arrive without its title or a name. Then all at once.
    const { heldUntil = 0 } = copyToRelay(store, other, realTime);
    expect(other.getRowIds('recipes')).toEqual([]);
    expect(heldUntil).toBeGreaterThan(realTime);
    const names = () => Object.values(other.getTable('recipeIngredients'));
    expect(names().every(({ ingredientName }) => Boolean(ingredientName))).toBe(true);
    let until: number | undefined = heldUntil;
    for (let count = 0; until !== undefined && count < 20; count++) {
      const before = other.getMergeableContentHashes();
      ({ heldUntil: until } = copyToRelay(store, other, until));
      expect(other.getMergeableContentHashes()).not.toEqual(before);
      for (const recipe of Object.values(other.getTable('recipes'))) {
        expect(recipe.title).toBeTruthy();
      }
    }
    expect(until).toBeUndefined();
    copyToRelay(store, relay, last);
    expect(other.getTables()).toEqual(relay.getTables());
  });

  it('hold back a new recipe that only has a changed line, in both directions', () => {
    const [from, to] = [newDevice(), newDevice()];
    const realTime = now();
    const id = addRecipe(from.store, pastaInput(), deps);
    const [line = ''] = from.store.getRowIds('recipeIngredients');
    setTime(realTime + 10 * MINUTE);
    from.store.setCell('recipeIngredients', line, 'ingredientName', 'fideo');
    const { heldUntil = 0 } = copyToRelay(from.store, from.relay, realTime);
    expect(from.relay.hasRow('recipes', id)).toBe(false);
    copyToRelay(from.store, from.relay, heldUntil);
    expect(copyFromRelay(from.relay, to.store, realTime)).toEqual({ heldUntil });
    expect(to.store.hasRow('recipes', id)).toBe(false);
    copyFromRelay(from.relay, to.store, heldUntil);
    expect(
      getRecipe(to.store, id)?.ingredients.map(({ ingredientName }) => ingredientName),
    ).toEqual(['fideo', 'sal']);
  });

  it('do not hold back the rest, nor count if they never sync', () => {
    const { store, relay } = newDevice();
    const realTime = now();
    const id = addRecipe(store, pastaInput(), deps);
    setTime(realTime + 10 * MINUTE);
    store.setCell('recipes', id, 'photoUri', 'photo:1');
    store.setValue('colorScheme', 'dark');
    expect(copyToRelay(store, relay, realTime)).toEqual({ heldUntil: undefined });
    expect(relay.getRowIds('recipes')).toEqual([id]);
  });

  it('come from a server whose clock is ahead of the device without touching its store', () => {
    const { a, server, id } = twoDevices();
    const realTime = now();
    setTime(realTime + 8 * MINUTE);
    server.setCell('recipes', id, 'title', 'Nuevo');
    a.relay.merge(server);
    expectEqualContent(a.relay, server);
    const before = a.store.getMergeableContent();
    const { heldUntil = 0 } = copyFromRelay(a.relay, a.store, realTime);
    expect(heldUntil).toBeGreaterThan(realTime);
    expect(a.store.getMergeableContent()).toEqual(before);
    expect(copyFromRelay(a.relay, a.store, heldUntil)).toEqual({ heldUntil: undefined });
    expect(getRecipe(a.store, id)?.title).toBe('Nuevo');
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
    const cellsIn = ({ store }: Device) =>
      store.getMergeableContent()[0][0].recipes?.[0][id]?.[0] ?? {};
    const deletedAt = cellsIn(b).createdAt?.[1];
    syncAll(server, a, b);
    expect(cellsIn(a).photoUri?.slice(0, 2)).toEqual([undefined, deletedAt]);
  });

  it('are finished on the next launch if the app closed right after copying them', async () => {
    const { a, b, server, id } = twoDevices({ photoUri: 'photo:a' });
    deleteRecipe(b.store, id);
    syncAll(server, b);
    a.relay.merge(server);
    copyFromRelay(a.relay, a.store);
    await reopen(a);
    expect(a.store.getTables()).toEqual({});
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

  it('win over a newer photo and a newer title on A', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(b.store, pastaInput(), deps);
    syncAll(server, b, a);
    deleteRecipe(b.store, id);
    edit(a, id, { title: 'Nuevo', photoUri: 'photo:new' });
    syncAll(server, a, b);
    for (const device of [a, b]) {
      expect(device.store.getTables()).toEqual({});
      await reopen(device);
      expect(device.store.getTables()).toEqual({});
    }
    syncAll(server, a, b);
    expectEqualContent(a.relay, b.relay, server);
    expectNothingPrivate(a.relay, b.relay, server);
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

describe('random edits and deletions on two devices', () => {
  const seeds = Array.from({ length: 20 }, (_seed, index) => index + 1);

  it.each(seeds)('end equal everywhere, with nothing private outside (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const devices = [a, b];
    devices.forEach(({ store }) => addSampleRecipes(store));
    const person = createRandomPerson(random);

    for (let round = 0; round < 12; round++) {
      for (let count = 0; count < 15; count++) {
        person.act(devices[random(2)] ?? a);
      }
      if (random(3) === 0) {
        await reopen(devices[random(2)] ?? a);
      }
      syncAll(server, ...(random(2) === 0 ? [a, b] : [b, a]));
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
      expect([...person.deletedRecipes].filter((id) => a.store.hasRow('recipes', id))).toEqual([]);
      expect(orphansIn(a.store)).toEqual([]);
      expectEqualContent(synced(a), synced(b), server);
    }
    expect(person.done.size).toBeGreaterThan(10);
  });
});
