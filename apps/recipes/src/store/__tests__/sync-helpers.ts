import { createMergeableStore } from 'tinybase';

import { addChatMessage } from '../chef-chat';
import { type AppStore, createAppStore } from '../create-store';
import { checkDeletions, deleteMarkedRecipes } from '../deletion-rule';
import { type ContentHashes, endFirstSync, restoreSamples } from '../first-sync';
import { addExtraItem, removeExtraItem } from '../grocery';
import { createDeletionKeeper } from '../keep-deletions';
import { exportContent, mergeContent } from '../mergeable-content';
import { applyStamped, type StampedStore } from '../mergeable-stamps';
import { addDish, removeDish, updateDish } from '../menus';
import { addRecipeMessage } from '../recipe-chat';
import { isRecentlyDeleted, moveToRecentlyDeleted, recoverRecipe } from '../recently-deleted';
import { addRecipe, type Deps, deleteRecipe, toggleFavorite, updateRecipe } from '../recipes';
import { noteArrivedPhotos } from '../photo-places';
import { createRelay, type Relay } from '../relay';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { MOCK_ID_PREFIX } from '../synced-data';
import { pastaInput } from './helpers';

/** Devices, their server and what people do, for the tests of what syncs. */

export const WEEK = '2026-12-21';

/** In every text that must stay on the device, to look for it later. */
export const PRIVATE = 'PRIVATE';

/** One clock for all devices, so that whatever happens later has a newer time. */
let time = 0;
let lastId = 0;
export const now = () => ++time;
export const deps: Deps = { newId: () => `id-${++lastId}`, now };

export function resetClock() {
  time = 1_700_000_000_000;
  lastId = 0;
}

export function setTime(newTime: number) {
  time = newTime;
}

/** What each device calls the space. */
export const SPACE = 'space-1';

export type Device = { store: AppStore; relay: Relay };

export function newDevice(): Device {
  return { store: createAppStore(undefined, now), relay: createRelay(undefined, SPACE) };
}

/** Shares the clock, as the devices ignore changes from more than 5 minutes ahead of theirs. */
export function newServer(): Relay {
  return createMergeableStore(undefined, now);
}

export function finishDeletions(store: StampedStore) {
  applyStamped(store, checkDeletions(store).changes);
}

/** What the sync client will do: copy, exchange with the server, copy back, with deletions finished. */
export function sync(server: Relay, ...devices: Device[]) {
  for (const { store, relay } of devices) {
    copyToRelay(store, relay);
    relay.merge(server);
    finishDeletions(relay);
    relay.merge(server);
    copyFromRelay(relay, store);
    noteArrivedPhotos(store, relay);
    finishDeletions(store);
  }
}

/** Syncs until every device has seen what the others did. */
export function syncAll(server: Relay, ...devices: Device[]) {
  sync(server, ...devices, ...devices);
}

/** The whole first download, for a store that needs no saving. */
export async function finishFirstDownload(store: AppStore, relay: Relay, hashes: ContentHashes) {
  return (await restoreSamples(store, relay, hashes)) && endFirstSync(store, relay);
}

/** Closes and opens the app: only the saved store is left, and the relay starts empty. */
export async function reopen(device: Device) {
  const store = createAppStore(undefined, now);
  const { text } = exportContent(device.store);
  await createDeletionKeeper(store).merge(() => mergeContent(store, text));
  device.store = store;
  device.relay = createRelay(undefined, SPACE);
}

/** Same values and time stamps in all of them. */
export function expectEqualContent(...relays: Relay[]) {
  const [first, ...others] = relays.map((relay) => relay.getMergeableContent());
  others.forEach((content) => expect(content).toEqual(first));
}

/** Nothing of the device in the whole content: ids, values, deleted things and their stamps. */
export function expectNothingPrivate(...relays: Relay[]) {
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
export function addPrivateData({ store }: Device, recipeId: string) {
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

/** Someone who does random things on their devices. */
export function createRandomPerson(random: (below: number) => number) {
  const deletedRecipes = new Set<string>();
  /** How many times each thing was done. */
  const done = new Map<string, number>();

  function act(device: Device) {
    const { store } = device;
    const pick = (ids: string[]) => ids[random(ids.length)] ?? '';
    const recipeId = pick(
      store.getRowIds('recipes').filter((id) => !id.startsWith(MOCK_ID_PREFIX)),
    );
    const dishId = pick(store.getRowIds('menuItems'));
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
      editRecipe: () =>
        updateRecipe(
          store,
          recipeId,
          pastaInput({
            title: text,
            photoUri: `photo:${PRIVATE}-${text}`,
            ingredients: pastaInput().ingredients.slice(random(3)),
            steps: Array.from({ length: random(4) }, (_step, index) => `${text}-${index}`),
          }),
          deps,
        ),
      deleteRecipe: () => {
        deletedRecipes.add(recipeId);
        return deleteRecipe(store, recipeId);
      },
      markRecipe: () => moveToRecentlyDeleted(store, recipeId, now),
      recoverRecipe: () => recoverRecipe(store, recipeId),
      endRecipe: () => {
        if (!isRecentlyDeleted(store, recipeId)) {
          return false;
        }
        deletedRecipes.add(recipeId);
        applyStamped(store, deleteMarkedRecipes(store, [recipeId]));
        return true;
      },
      toggleFavorite: () => toggleFavorite(store, recipeId, deps),
      addDish: () =>
        !isRecentlyDeleted(store, recipeId) &&
        addDish(store, { ...placement, weekStart: WEEK, recipeId }, deps),
      updateDish: () => updateDish(store, dishId, placement),
      removeDish: () => removeDish(store, dishId),
      addLine: () => addExtraItem(store, WEEK, { name: text }, deps),
      tickLine: () => store.setCell('groceryItems', lineId, 'checked', random(2) === 0),
      removeLine: () => removeExtraItem(store, lineId),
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

  return { act, deletedRecipes, done };
}

/** The tables that sync as the app shows them, without mocks and photos. */
export function seenOn({ store }: Device) {
  const { chefMessages, recipeMessages, photoPlaces, ...tables } = store.getTables();
  return Object.fromEntries(
    Object.entries(tables)
      .map(([tableId, rows]): [string, [string, object][]] => [
        tableId,
        Object.entries(rows)
          .filter(([rowId]) => !rowId.startsWith(MOCK_ID_PREFIX))
          .map(([rowId, row]) => [
            rowId,
            { ...row, photoUri: undefined, photoPickedAt: undefined },
          ]),
      ])
      .filter(([, rows]) => rows.length > 0)
      .map(([tableId, rows]) => [tableId, Object.fromEntries(rows)]),
  );
}
