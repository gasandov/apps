import { createMergeableStore } from 'tinybase';

import { menuRecipesFromStore, applyChefMenu } from '../chef-menu';
import { type AppStore, createAppStore } from '../create-store';
import { deleteMarkedRecipes } from '../deletion-rule';
import { groceryListFromTables } from '../grocery';
import { exportContent, mergeContent } from '../mergeable-content';
import { allCells, applyStamped } from '../mergeable-stamps';
import { addDish, weekDishesFromTables } from '../menus';
import {
  deletedRecipesFromTable,
  hasRecipe,
  liveRecipes,
  moveToRecentlyDeleted,
  recoverRecipe,
} from '../recently-deleted';
import {
  addRecipe,
  deleteRecipe,
  filterableRecipesFromTables,
  getRecipe,
  isPhotoUsed,
  listRecipeIds,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { createRelay, type Relay } from '../relay';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { orphansIn, pastaInput } from './helpers';
import {
  deps,
  type Device,
  expectEqualContent,
  finishDeletions,
  newDevice,
  newServer,
  now,
  resetClock,
  seenOn,
  sync,
  syncAll,
  WEEK,
} from './sync-helpers';

jest.mock('@/lib/uuid', () => ({}));

beforeEach(resetClock);

const PLACEMENT = { day: 1, meal: 'lunch', course: 'main', servings: 2, days: 1 } as const;

/** What the person sees of the recipes, everywhere. */
function shownIn(store: AppStore) {
  const { recipeIngredients, menuItems, ingredients, groceryItems, mealsOut, favorites } = {
    recipeIngredients: store.getTable('recipeIngredients'),
    menuItems: store.getTable('menuItems'),
    ingredients: store.getTable('ingredients'),
    groceryItems: store.getTable('groceryItems'),
    mealsOut: store.getTable('mealsOut'),
    favorites: store.getTable('favorites'),
  };
  const recipes = liveRecipes(store.getTable('recipes'));
  return {
    list: filterableRecipesFromTables({ recipes, recipeIngredients, favorites }),
    ids: listRecipeIds(store),
    chef: menuRecipesFromStore(store),
    menu: weekDishesFromTables(WEEK, { menuItems, recipes }),
    groceries: groceryListFromTables(WEEK, {
      recipes,
      recipeIngredients,
      menuItems,
      ingredients,
      groceryItems,
      mealsOut,
    }),
  };
}

/** A favorite with a photo and a place in the menu. */
function addFullRecipe(store: AppStore, title = 'Mole') {
  const id = addRecipe(store, pastaInput({ title, photoUri: 'photo:a' }), deps);
  toggleFavorite(store, id, deps);
  addDish(store, { weekStart: WEEK, recipeId: id, ...PLACEMENT }, deps);
  return id;
}

const mark = ({ store }: Pick<Device, 'store'>, id: string) =>
  moveToRecentlyDeleted(store, id, now);
/** As `deleteForGood`, without a disk. */
const end = ({ store }: Pick<Device, 'store'>, ...ids: string[]) =>
  applyStamped(store, deleteMarkedRecipes(store, ids));
/** Nothing of any recipe is left, only the week that it was in. */
const expectGone = (...devices: Device[]) =>
  devices.forEach(({ store }) => expect(store.getTableIds()).toEqual(['menus']));
const titleOn = ({ store }: Device, id: string) => getRecipe(store, id)?.title;

describe('a recently deleted recipe', () => {
  it('shows nowhere, and comes back whole', () => {
    const { store } = newDevice();
    const id = addFullRecipe(store);
    const before = [shownIn(store), store.getTables()];
    expect(mark({ store }, id)).toBe(true);
    expect(shownIn(store)).toEqual({ list: [], ids: [], chef: [], menu: [], groceries: [] });
    expect(getRecipe(store, id)).toBeUndefined();
    expect(hasRecipe(store, id)).toBe(false);
    expect(deletedRecipesFromTable(store.getTable('recipes'))).toMatchObject([
      { id, title: 'Mole', photoUri: 'photo:a' },
    ]);
    expect(recoverRecipe(store, id)).toBe(true);
    expect([shownIn(store), store.getTables()]).toEqual(before);
  });

  it('can not be planned, by hand or by CHEF, nor marked as a favorite', () => {
    const { store } = newDevice();
    const id = addRecipe(store, pastaInput(), deps);
    mark({ store }, id);
    expect(() => addDish(store, { weekStart: WEEK, recipeId: id, ...PLACEMENT }, deps)).toThrow();
    const item = { recipeId: id, day: 1, meal: 'lunch', servings: 2 } as const;
    expect(applyChefMenu(store, WEEK, [item], 'fill', deps)).toBe(0);
    expect(toggleFavorite(store, id, deps)).toBe(false);
  });

  it('keeps its first date, its photo and an edit that was already open', () => {
    const { store } = newDevice();
    const id = addFullRecipe(store);
    expect(recoverRecipe(store, id)).toBe(false);
    mark({ store }, id);
    const date = store.getCell('recipes', id, 'deletedAt');
    expect(mark({ store }, id)).toBe(false);
    updateRecipe(store, id, pastaInput({ title: 'Editado', photoUri: 'photo:a' }), deps);
    expect(store.getCell('recipes', id, 'deletedAt')).toBe(date);
    expect(isPhotoUsed(store, 'photo:a')).toBe(true);
    recoverRecipe(store, id);
    expect(getRecipe(store, id)?.title).toBe('Editado');
  });

  it('lists the last one deleted first', () => {
    const { store } = newDevice();
    const ids = ['A', 'B', 'C'].map((title) => addRecipe(store, pastaInput({ title }), deps));
    [ids[1], ids[0], ids[2]].forEach((id) => mark({ store }, id ?? ''));
    const deleted = deletedRecipesFromTable(store.getTable('recipes'));
    expect(deleted.map(({ title }) => title)).toEqual(['C', 'A', 'B']);
  });
});

describe('several devices', () => {
  let server: Relay;
  let devices: [Device, Device, Device];
  let id: string;

  beforeEach(() => {
    server = newServer();
    devices = [newDevice(), newDevice(), newDevice()];
    id = addFullRecipe(devices[0].store);
    syncAll(server, ...devices);
  });

  /** All devices sync, and end equal and with nothing half deleted. */
  function meet(...order: readonly number[]) {
    order.forEach((index) => sync(server, devices[index] ?? devices[0]));
    syncAll(server, ...devices);
    expectEqualContent(...devices.map(({ relay }) => relay), server);
    devices.forEach(({ store }) => expect(orphansIn(store)).toEqual([]));
    expect(seenOn(devices[1])).toEqual(seenOn(devices[0]));
    expect(seenOn(devices[2])).toEqual(seenOn(devices[0]));
  }
  const titles = () => devices.map((device) => titleOn(device, id));
  const all = <Value>(value: Value) => [value, value, value];

  it.each([
    ['the edit later', false, [0, 1]],
    ['the edit later, sent first', false, [1, 0]],
    ['the edit earlier', true, [0, 1]],
    ['the edit earlier, sent first', true, [1, 0]],
  ])('deleted on one and edited on another, %s', (_name, isEditFirst, order) => {
    const [one, two, three] = devices;
    const steps = [
      () => mark(one, id),
      () => updateRecipe(two.store, id, pastaInput({ title: 'Editado', steps: ['1'] }), deps),
    ];
    (isEditFirst ? steps.reverse() : steps).forEach((step) => step());
    meet(...order);
    expect(titles()).toEqual(all(undefined));
    expect(three.store.getCell('recipes', id, 'title')).toBe('Editado');

    recoverRecipe(three.store, id);
    meet(2);
    expect(titles()).toEqual(all('Editado'));
    expect(getRecipe(one.store, id)?.steps).toEqual(['1']);
    expect(shownIn(one.store).menu).toHaveLength(1);
    // The photo never left the devices.
    expect(one.store.getCell('recipes', id, 'photoUri')).toBe('photo:a');
  });

  it('deleted and recovered on both while offline: what was done last counts', () => {
    const [one, two] = devices;
    mark(one, id);
    mark(two, id);
    recoverRecipe(one.store, id);
    recoverRecipe(two.store, id);
    meet(0, 1);
    expect(titles()).toEqual(all('Mole'));

    mark(one, id);
    recoverRecipe(one.store, id);
    mark(two, id);
    meet(1, 0);
    expect(titles()).toEqual(all(undefined));
    expect(devices.map(({ store }) => store.hasRow('recipes', id))).toEqual(all(true));
  });

  it.each([[[0, 1]], [[1, 0]]])(
    'recovered on one and deleted for good on another: it is gone everywhere (%j)',
    (order) => {
      const [one, two] = devices;
      mark(one, id);
      syncAll(server, ...devices);
      recoverRecipe(two.store, id);
      updateRecipe(two.store, id, pastaInput({ title: 'Otra vez' }), deps);
      end(one, id);
      meet(...order);
      expectGone(...devices);
    },
  );

  it('deleted for good on all at once: they write exactly the same', () => {
    mark(devices[0], id);
    syncAll(server, ...devices);
    devices.forEach((device) => end(device, id));
    const [first, ...others] = devices.map((device) => {
      // The photo is of each device.
      const cells = allCells(device.store, { recipes: { [id]: true } }).recipes?.[id];
      return Object.entries(cells ?? {}).filter(([cellId]) => !cellId.startsWith('photo'));
    });
    expect(first?.map(([, stamp]) => stamp?.[0])).toEqual(Array(13).fill(undefined));
    others.forEach((cells) => expect(cells).toEqual(first));
    meet(0, 1, 2);
    expectGone(...devices);
  });

  it('a device that was away all that time does not bring it back, not even with an edit', () => {
    const [one, two, three] = devices;
    mark(one, id);
    sync(server, one, two);
    end(one, id);
    sync(server, one, two);
    updateRecipe(three.store, id, pastaInput({ title: 'Vieja', steps: ['1', '2', '3'] }), deps);
    meet(2);
    expectGone(...devices);
  });

  it('deletes for good nothing that is not marked', () => {
    const [one] = devices;
    const content = one.store.getMergeableContent();
    end(one, id, 'unknown', '__proto__');
    expect(one.store.getMergeableContent()).toEqual(content);
  });
});

describe('an app from before this', () => {
  /** The saved store as that version creates it. */
  function createOldStore(): AppStore {
    const [tables, values] = JSON.parse(createAppStore().getSchemaJson());
    delete tables.recipes.deletedAt;
    // Its schema can't be typed here; the test only uses what both versions have.
    return createMergeableStore(undefined, now).setSchema(tables, values) as unknown as AppStore;
  }

  it('goes on showing the recipe, with everything, and its edits are kept', () => {
    const [fresh, old] = [newDevice(), { store: createOldStore(), relay: createRelay() }];
    const server = newServer();
    const id = addFullRecipe(fresh.store);
    mark(fresh, id);
    sync(server, fresh);
    // It doesn't know the cell, so its copy leaves it out.
    old.relay.merge(server);
    const [tables] = old.relay.getMergeableContent();
    const recipes = tables[0].recipes?.[0] ?? {};
    copyFromRelay(old.relay, old.store);
    expect(Object.keys(recipes[id]?.[0] ?? {})).toContain('deletedAt');
    expect(old.store.getCell('recipes', id, 'title')).toBe('Mole');

    updateRecipe(old.store, id, pastaInput({ title: 'Editado' }), deps);
    copyToRelay(old.store, old.relay);
    old.relay.merge(server);
    syncAll(server, fresh);
    expect(hasRecipe(fresh.store, id)).toBe(false);
    recoverRecipe(fresh.store, id);
    expect(titleOn(fresh, id)).toBe('Editado');

    // A deletion of that version is for good.
    old.store.transaction(() => deleteRecipe(old.store, id));
    copyToRelay(old.store, old.relay);
    finishDeletions(old.relay);
    old.relay.merge(server);
    syncAll(server, fresh);
    expectGone(fresh);
  });

  it('reads what this one saved, as when both are open in two tabs', async () => {
    const { store } = newDevice();
    const id = addFullRecipe(store);
    mark({ store }, id);
    const old = createOldStore();
    await mergeContent(old, exportContent(store).text);
    expect(old.getCell('recipes', id, 'title')).toBe('Mole');
    expect(old.getRowCount('recipeSteps')).toBe(2);
    // And back: nothing is lost, and what is deleted here stays deleted.
    await mergeContent(store, exportContent(old).text);
    expect(hasRecipe(store, id)).toBe(false);
    recoverRecipe(store, id);
    expect(titleOn({ store, relay: createRelay() }, id)).toBe('Mole');
  });
});
