import type { AppStore } from '../create-store';
import { deleteMarkedRecipes } from '../deletion-rule';
import { addExtraItem, type GroceryListItem, setItemChecked } from '../grocery';
import { TICKS_KEPT_MS } from '../held-back';
import { applyStamped } from '../mergeable-stamps';
import { addDish, removeDish } from '../menus';
import { moveToRecentlyDeleted } from '../recently-deleted';
import { addRecipe, deleteRecipe, toggleFavorite } from '../recipes';
import { createRelay } from '../relay';
import { copyToRelay } from '../relay-copy';
import { addSampleRecipes } from '../sample-recipes';
import { copyPartToRelay } from '../upload-parts';
import { pastaInput, SAMPLE_IDS } from './helpers';
import {
  deps,
  type Device,
  finishDeletions,
  newDevice,
  newServer,
  now,
  resetClock,
  setTime,
  sync,
  syncAll,
} from './sync-helpers';

jest.mock('@/lib/uuid', () => ({ newId: () => 'unused' }));

const DAY = 24 * 60 * 60_000;
/** A Monday. The new space is created at noon. */
const CREATED = Date.UTC(2027, 5, 7, 12);

beforeEach(resetClock);

/** All that a store would send to a space, also what was deleted. */
function sent({ store }: Pick<Device, 'store'>, spaceCreatedAt?: number) {
  const relay = createRelay(spaceCreatedAt);
  copyToRelay(store, relay, CREATED + DAY);
  const [tables] = relay.getMergeableTableDiff({});
  return (tableId: string) => Object.keys(tables[0][tableId]?.[0] ?? {});
}

/** The same device in a space created now, as after joining it. */
const joins = ({ store }: Device): Device => ({ store, relay: createRelay(CREATED) });

const tick = (store: AppStore, weekStart: string, id: string) =>
  setItemChecked(
    store,
    weekStart,
    {
      id,
      name: 'jitomate',
      quantity: 1,
      unit: null,
      section: 'other',
      checked: false,
      extra: false,
      cleared: false,
    } satisfies GroceryListItem,
    true,
  );
const mondayBefore = (weeks: number) =>
  new Date(CREATED - weeks * 7 * DAY).toISOString().slice(0, 10);

describe('deletions', () => {
  function withDeletions(): Device {
    const device = newDevice();
    const { store } = device;
    const [kept, before, after] = ['kept', 'before', 'after'].map((title) =>
      addRecipe(store, pastaInput({ title }), { ...deps, newId: idsFrom(title) }),
    );
    toggleFavorite(store, before ?? '', deps);
    const dish = addDish(
      store,
      {
        weekStart: mondayBefore(1),
        recipeId: kept ?? '',
        day: 0,
        meal: 'lunch',
        course: 'main',
        servings: 2,
        days: 1,
      },
      deps,
    );
    removeDish(store, dish);
    deleteRecipe(store, before ?? '');
    setTime(CREATED);
    deleteRecipe(store, after ?? '');
    return device;
  }
  function idsFrom(name: string) {
    let next = 0;
    return () => (next === 0 ? (next++, name) : `${name}-${next++}`);
  }

  it('leaves out what was deleted before the space, with its rows, and sends the rest', () => {
    const inSpace = sent(withDeletions(), CREATED);
    expect(inSpace('recipes').sort()).toEqual(['after', 'kept']);
    expect(inSpace('recipeIngredients').some((id) => id.startsWith('before'))).toBe(false);
    expect(inSpace('recipeIngredients').some((id) => id.startsWith('after'))).toBe(true);
    expect(inSpace('favorites')).toEqual([]);
    expect(inSpace('menuItems')).toEqual([]);
  });

  it('sends everything if it is not known when the space was created', () => {
    const inSpace = sent(withDeletions());
    expect(inSpace('recipes').sort()).toEqual(['after', 'before', 'kept']);
    expect(inSpace('favorites')).toEqual(['before']);
    expect(inSpace('menuItems')).toHaveLength(1);
  });

  it('always sends those of samples, which every new device brings', () => {
    const device = newDevice();
    addSampleRecipes(device.store);
    deleteRecipe(device.store, SAMPLE_IDS[0]);
    expect(sent(device, CREATED)('recipes')).toContain(SAMPLE_IDS[0]);
  });

  it('leaves nothing pending: copying again does nothing, in parts or not', () => {
    const { store } = withDeletions();
    const relay = createRelay(CREATED);
    const options = { now: CREATED + DAY };
    expect(copyPartToRelay(store, relay, options)).toMatchObject({ done: true, recipesLeft: 0 });
    copyPartToRelay(store, relay, options); // Every recipe is read once more, for its photo.
    const before = relay.getMergeableContentHashes();
    const read = jest.spyOn(store, 'getMergeableCellDiff');
    expect(copyPartToRelay(store, relay, options)).toEqual({
      done: true,
      size: 0,
      recipesLeft: 0,
      heldUntil: undefined,
    });
    // Not even read again: years of them would make each exchange slow.
    const rowsRead = read.mock.calls.flatMap(([tables]) =>
      Object.values(tables).flatMap((rows) => Object.keys(rows)),
    );
    expect(rowsRead).toEqual([]);
    expect(copyToRelay(store, relay, CREATED + DAY)).toEqual({ heldUntil: undefined });
    expect(relay.getMergeableContentHashes()).toEqual(before);
  });
});

describe('a deleted recipe that another device brings', () => {
  /** `knows` deleted a recipe that `late`, offline since before, still has. */
  function apart() {
    const oldServer = newServer();
    const [knows, late] = [newDevice(), newDevice()];
    const id = addRecipe(knows.store, pastaInput({ title: 'Vieja' }), deps);
    addRecipe(knows.store, pastaInput({ title: 'Otra' }), deps);
    syncAll(oldServer, knows, late);
    return { id, knows, late };
  }

  it('is deleted again as soon as one that knows it connects', () => {
    const { id, knows, late } = apart();
    deleteRecipe(knows.store, id);
    setTime(CREATED + DAY);
    const [one, two, server] = [joins(knows), joins(late), newServer()];
    sync(server, one, two);
    // Nobody in the space knew of the deletion until now, so it is back for a moment.
    expect(server.hasRow('recipes', id)).toBe(true);
    syncAll(server, one, two);
    for (const store of [server, one.store, two.store]) {
      expect(store.getRowIds('recipes')).toHaveLength(1);
      expect(store.hasRow('recipes', id)).toBe(false);
    }
    // Its lines and steps go too.
    expect(two.store.getRowIds('recipeIngredients')).toHaveLength(
      one.store.getRowIds('recipeIngredients').length,
    );
  });

  it('stays only while no device that knows it is in the space', () => {
    const { id, knows, late } = apart();
    deleteRecipe(knows.store, id);
    setTime(CREATED + DAY);
    const [two, server] = [joins(late), newServer()];
    syncAll(server, two);
    expect(two.store.hasRow('recipes', id)).toBe(true);
    syncAll(server, joins(knows), two);
    expect(two.store.hasRow('recipes', id)).toBe(false);
  });

  it('is deleted for good after the move with the time of its mark, of before', () => {
    const { id, knows, late } = apart();
    moveToRecentlyDeleted(knows.store, id, now);
    setTime(CREATED + DAY);
    const [one, two, server] = [joins(knows), joins(late), newServer()];
    syncAll(server, one, two);
    expect(two.store.getCell('recipes', id, 'deletedAt')).toBeTruthy();
    // The app opens again, so its relay has nothing when the 30 days end.
    one.relay = createRelay(CREATED);
    applyStamped(one.store, deleteMarkedRecipes(one.store, [id]));
    finishDeletions(one.store);
    syncAll(server, one, two);
    expect(server.hasRow('recipes', id)).toBe(false);
    expect(two.store.hasRow('recipes', id)).toBe(false);
  });
});

describe('grocery lists', () => {
  it('leaves out the ticks of old weeks, but never what someone typed', () => {
    const device = newDevice();
    tick(device.store, mondayBefore(9), 'old');
    tick(device.store, mondayBefore(7), 'recent');
    addExtraItem(
      device.store,
      mondayBefore(9),
      { name: 'servilletas' },
      { ...deps, newId: () => 'typed' },
    );
    expect(sent(device, CREATED)('groceryItems').sort()).toEqual(['recent', 'typed']);
    expect(sent(device)('groceryItems')).toHaveLength(3);
    // They stay on the device.
    expect(device.store.getRowIds('groceryItems')).toHaveLength(3);
    expect(TICKS_KEPT_MS).toBe(56 * DAY);
  });

  it('sends one of an old week that changed since the space exists', () => {
    const device = newDevice();
    tick(device.store, mondayBefore(20), 'old');
    setTime(CREATED);
    device.store.setCell('groceryItems', 'old', 'cleared', true);
    expect(sent(device, CREATED)('groceryItems')).toEqual(['old']);
  });

  it.each(['week-2027-13-45', 'week-', 'otra'])('sends one of a strange week: %s', (menuId) => {
    const device = newDevice();
    tick(device.store, mondayBefore(20), 'old');
    device.store.setCell('groceryItems', 'old', 'menuId', menuId);
    expect(sent(device, CREATED)('groceryItems')).toEqual(['old']);
  });
});
