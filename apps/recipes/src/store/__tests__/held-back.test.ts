import { timeOf } from '../change-times';
import type { AppStore } from '../create-store';
import { deleteMarkedRecipes, recipeDeletionTimes } from '../deletion-rule';
import { addExtraItem, type GroceryListItem, setItemChecked } from '../grocery';
import { staysOut, TICKS_KEPT_MS } from '../held-back';
import { applyStamped } from '../mergeable-stamps';
import { addDish, removeDish } from '../menus';
import { moveToRecentlyDeleted, recoverRecipe } from '../recently-deleted';
import { addRecipe, getRecipe, toggleFavorite, updateRecipe } from '../recipes';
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
  syncAll,
} from './sync-helpers';

jest.mock('@/lib/uuid', () => ({ newId: () => 'unused' }));

const DAY = 24 * 60 * 60_000;
/** A Monday in the past, as `sync` goes by the real clock. The new space is created at noon. */
const CREATED = Date.UTC(2026, 5, 8, 12);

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

/** What the person deletes for good, or the end of its 30 days. */
function deleteForGood(store: AppStore, id: string) {
  moveToRecentlyDeleted(store, id, now);
  applyStamped(store, deleteMarkedRecipes(store, [id]));
}

const planDish = (store: AppStore, recipeId: string, id: string) =>
  addDish(
    store,
    {
      weekStart: mondayBefore(1),
      recipeId,
      day: 0,
      meal: 'lunch',
      course: 'main',
      servings: 2,
      days: 1,
    },
    { ...deps, newId: () => id },
  );

/** Ids that say whose each row is. */
function idsFrom(name: string) {
  let next = 0;
  return () => (next === 0 ? (next++, name) : `${name}-${next++}`);
}
const addNamed = (store: AppStore, title: string) =>
  addRecipe(store, pastaInput({ title }), { ...deps, newId: idsFrom(title) });

describe('deletions', () => {
  function withDeletions(): Device {
    const device = newDevice();
    const { store } = device;
    for (const title of ['kept', 'before', 'after']) {
      addNamed(store, title);
      planDish(store, title, `${title}-dish`);
      toggleFavorite(store, title, deps);
    }
    deleteForGood(store, 'before');
    setTime(CREATED);
    deleteForGood(store, 'after');
    return device;
  }

  it('sends a recipe deleted before the space without what went with it, and the rest whole', () => {
    const inSpace = sent(withDeletions(), CREATED);
    expect(inSpace('recipes').sort()).toEqual(['after', 'before', 'kept']);
    for (const tableId of ['recipeIngredients', 'recipeSteps', 'menuItems', 'favorites']) {
      const owners = new Set(inSpace(tableId).map((id) => id.replace(/-.*/, '')));
      expect([tableId, ...owners].sort()).toEqual([tableId, 'after', 'kept'].sort());
    }
  });

  it('sends everything if it is not known when the space was created', () => {
    const inSpace = sent(withDeletions());
    expect(inSpace('recipeSteps').some((id) => id.startsWith('before'))).toBe(true);
    expect(inSpace('favorites').sort()).toEqual(['after', 'before', 'kept']);
    expect(inSpace('menuItems')).toHaveLength(3);
  });

  it('sends what was deleted by itself, whatever became of its recipe', () => {
    const device = newDevice();
    const { store } = device;
    addNamed(store, 'kept');
    addNamed(store, 'gone');
    for (const id of ['kept', 'gone']) {
      planDish(store, id, `${id}-dish`);
      removeDish(store, `${id}-dish`);
      toggleFavorite(store, id, deps);
      toggleFavorite(store, id, deps);
      updateRecipe(store, id, pastaInput({ title: id, steps: ['Uno.'] }), deps);
    }
    const removed = pastaInput().steps.length - 1;
    deleteForGood(store, 'gone');
    const inSpace = sent(device, CREATED);
    expect(inSpace('menuItems').sort()).toEqual(['gone-dish', 'kept-dish']);
    expect(inSpace('favorites').sort()).toEqual(['gone', 'kept']);
    // All of one recipe, and of the other one only what an edit had taken away.
    expect(inSpace('recipeSteps')).toHaveLength(pastaInput().steps.length + removed);
  });

  it('never leaves out the recipe itself, even with that time in every cell', () => {
    const time = timeOf(CREATED - DAY);
    const isLeftOut = (tableId: string) =>
      staysOut(tableId, { title: [undefined, time] }, CREATED, () => new Set([time]));
    expect(['recipes', 'recipeSteps'].map(isLeftOut)).toEqual([false, true]);
  });

  it('sends what someone edited after the recipe was marked', () => {
    const device = newDevice();
    const { store } = device;
    addNamed(store, 'edited');
    moveToRecentlyDeleted(store, 'edited', now);
    const [first = ''] = store.getRowIds('recipeSteps');
    store.setCell('recipeSteps', first, 'text', 'Otra cosa.');
    applyStamped(store, deleteMarkedRecipes(store, ['edited']));
    expect(sent(device, CREATED)('recipeSteps')).toEqual([first]);
  });

  it('goes by the last deletion of a recipe that was recovered', () => {
    const device = newDevice();
    const { store } = device;
    addNamed(store, 'again');
    moveToRecentlyDeleted(store, 'again', now);
    recoverRecipe(store, 'again');
    expect(recipeDeletionTimes(store).size).toBe(0);
    deleteForGood(store, 'again');
    expect(recipeDeletionTimes(store).size).toBe(1);
    expect(sent(device, CREATED)('recipes')).toEqual(['again']);
    expect(sent(device, CREATED)('recipeSteps')).toEqual([]);
  });

  it('always sends those of samples, which may come back, with their dishes', () => {
    const device = newDevice();
    addSampleRecipes(device.store);
    planDish(device.store, SAMPLE_IDS[0], 'dish');
    deleteForGood(device.store, SAMPLE_IDS[0]);
    const [inSpace, all] = [sent(device, CREATED), sent(device)];
    for (const tableId of ['recipes', 'recipeIngredients', 'recipeSteps', 'menuItems']) {
      expect(inSpace(tableId)).toEqual(all(tableId));
    }
    expect(inSpace('menuItems')).toEqual(['dish']);
  });

  it('does not go by a copy of a sample that a backup brought', () => {
    const { store } = newDevice();
    const id = `restored-1-${SAMPLE_IDS[0]}`;
    addNamed(store, id); // Its title is also its id.
    deleteForGood(store, id);
    expect(getRecipe(store, id)).toBeUndefined();
    expect(recipeDeletionTimes(store).size).toBe(0);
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

describe('a device that was offline', () => {
  /** `late` didn't connect since `knows` had these same two recipes. */
  function apart() {
    const [knows, late] = [newDevice(), newDevice()];
    addNamed(knows.store, 'sopa');
    addNamed(knows.store, 'mole');
    syncAll(newServer(), knows, late);
    return { knows, late };
  }

  it('learns that a recipe was deleted, and leaves nothing of what it added to it', () => {
    const { knows, late } = apart();
    toggleFavorite(knows.store, 'mole', deps);
    deleteForGood(knows.store, 'mole');
    const more = pastaInput({ title: 'Editada', steps: ['1', '2', '3', '4', '5', '6'] });
    updateRecipe(late.store, 'mole', more, deps);
    planDish(late.store, 'mole', 'dish');
    toggleFavorite(late.store, 'mole', deps);
    setTime(CREATED + DAY);

    // The one that knows it isn't there any more.
    const [one, two, server] = [joins(knows), joins(late), newServer()];
    syncAll(server, one);
    syncAll(server, two);
    syncAll(server, one, two);
    for (const store of [server, one.store, two.store]) {
      expect(store.getRowIds('recipes')).toEqual(['sopa']);
      expect(store.getRowIds('menuItems')).toEqual([]);
      expect(store.getRowIds('favorites')).toEqual([]);
      for (const tableId of ['recipeIngredients', 'recipeSteps'] as const) {
        const owners = store.getRowIds(tableId).map((id) => store.getCell(tableId, id, 'recipeId'));
        expect(new Set(owners)).toEqual(new Set(['sopa']));
      }
    }
  });

  it('learns which lines an edit took away, so that what is written later stays', () => {
    const { knows, late } = apart();
    updateRecipe(knows.store, 'sopa', pastaInput({ title: 'sopa', steps: ['Uno.'] }), deps);
    setTime(CREATED + DAY);
    const [one, two, server] = [joins(knows), joins(late), newServer()];
    syncAll(server, one);
    syncAll(server, two);
    expect(getRecipe(two.store, 'sopa')?.steps).toEqual(['Uno.']);
    const steps = ['Nuevo 1.', 'Nuevo 2.', 'Nuevo 3.'];
    updateRecipe(two.store, 'sopa', pastaInput({ title: 'sopa', steps }), deps);
    syncAll(server, two);
    syncAll(server, one, two);
    expect([one, two].map(({ store }) => getRecipe(store, 'sopa')?.steps)).toEqual([steps, steps]);
  });

  it('deletes for good after the move, with the time of a mark of before', () => {
    const { knows, late } = apart();
    moveToRecentlyDeleted(knows.store, 'mole', now);
    setTime(CREATED + DAY);
    const [one, two, server] = [joins(knows), joins(late), newServer()];
    syncAll(server, one, two);
    expect(two.store.getCell('recipes', 'mole', 'deletedAt')).toBeTruthy();
    // The app opens again, so its relay has nothing when the 30 days end.
    one.relay = createRelay(CREATED);
    applyStamped(one.store, deleteMarkedRecipes(one.store, ['mole']));
    finishDeletions(one.store);
    syncAll(server, one, two);
    for (const store of [server, two.store]) {
      expect(store.getRowIds('recipes')).toEqual(['sopa']);
      expect(store.getRowIds('recipeSteps').some((id) => id.startsWith('mole'))).toBe(false);
    }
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

  it.each(['week-2026-13-45', 'week-', 'otra'])('sends one of a strange week: %s', (menuId) => {
    const device = newDevice();
    tick(device.store, mondayBefore(20), 'old');
    device.store.setCell('groceryItems', 'old', 'menuId', menuId);
    expect(sent(device, CREATED)('groceryItems')).toEqual(['old']);
  });
});
