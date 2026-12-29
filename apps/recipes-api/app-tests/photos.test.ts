import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { AppStore } from '@/store/create-store';
import { photoSent, photosToSend } from '@/store/recipe-photos';
import { addRecipe } from '@/store/recipes';
import { createRelay } from '@/store/relay';
import { copyToRelay } from '@/store/relay-copy';
import { hasRoomForPhoto, weighSpace } from '@/store/space-room';
import { CLOSE } from '../src/sync/connections';
import { MAX_ROOM } from '../src/sync/room-limits';
import { SPACE, SYNCED, until } from './device';
import { fullRecipe, recipe } from './recipes';
import { useSpaces } from './spaces';

/** The rows of the photos in the real room (decision 0034). Nothing goes to R2 here. */

const { addDevice, untilEqual } = useSpaces();

/** What the owner accepted: full recipes that fit with a photo each. About 900 fit without them. */
const FULL_RECIPES = 888;

const addWithPhoto = (store: AppStore, title: string) =>
  addRecipe(store, { ...fullRecipe(title), photoUri: `photo:${randomUUID()}` });

function sendPhotos(store: AppStore, spaceId = SPACE) {
  const now = Date.now();
  photosToSend(store, spaceId, now).forEach((photo) => photoSent(store, photo, spaceId, now));
}

function relayOf(store: AppStore) {
  const relay = createRelay(undefined, SPACE);
  copyToRelay(store, relay);
  return relay;
}

it(`has room for ${FULL_RECIPES} full recipes with a photo each, and for no more`, async () => {
  const fill = (store: AppStore) =>
    store.transaction(() => {
      for (let index = 0; index < FULL_RECIPES; index++) addWithPhoto(store, `Receta ${index}`);
    });
  const one = await addDevice({
    fill(store) {
      fill(store);
      sendPhotos(store);
    },
  });
  await until(() => expect(one.state).toEqual(SYNCED));
  expect(one.closeCodes).toEqual([]);
  expect(one.store.getRowIds('recipePhotos')).toHaveLength(FULL_RECIPES);
  const relay = relayOf(one.store);
  expect(weighSpace(relay)).toBeLessThanOrEqual(MAX_ROOM);

  // There is no room for another recipe like those, but there was for each of these photos.
  addRecipe(one.store, fullRecipe('Otra'));
  expect(weighSpace(relayOf(one.store))).toBeGreaterThan(MAX_ROOM);
  expect(hasRoomForPhoto(relay)).toBe(true);
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'spaceFull' }));
});

it('takes a recipe that still fits, although its photo no longer does', async () => {
  const one = await addDevice({
    fill(store) {
      store.transaction(() => {
        for (let index = 0; index < 912; index++) addRecipe(store, fullRecipe(`Receta ${index}`));
      });
      // A long text, within what a recipe may have, leaves room for the next recipe and little else.
      const weight = () => weighSpace(relayOf(store));
      const before = weight();
      const photoUri = `photo:${randomUUID()}`;
      const example = addRecipe(store, recipe({ title: 'Sopa', photoUri }));
      const added = weight() - before;
      store.delRow('recipes', example);
      const [first = ''] = store.getRowIds('recipes');
      const padding = Math.floor((MAX_ROOM - weight() - added - 500) / 4);
      store.setCell('recipes', first, 'description', 'x'.repeat(padding));
    },
  });
  await until(() => expect(one.state).toEqual(SYNCED));
  expect(hasRoomForPhoto(relayOf(one.store))).toBe(false); // S8.5 won't upload it…

  // …but another device may have taken the last room since it asked.
  const soup = recipe({ title: 'Sopa', photoUri: `photo:${randomUUID()}` });
  const added = addRecipe(one.store, soup);
  sendPhotos(one.store);
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'spaceFull' }));
  expect(one.closeCodes).toEqual([CLOSE.too_large]);
  const two = await addDevice({ code: one.code });
  await until(() => expect(two.state).toEqual(SYNCED));
  expect(two.store.getCell('recipes', added, 'title')).toBe('Sopa');
  expect(two.store.getRowIds('recipeSteps').length).toBe(one.store.getRowIds('recipeSteps').length);
  expect(two.store.getRowIds('recipePhotos')).toEqual([]);
  await untilEqual(two);
});

it('says nothing to a new space of the photos that only the old one has', async () => {
  const one = await addDevice({ fill: (store) => void addWithPhoto(store, 'Mole') });
  await until(() => expect(one.state).toEqual(SYNCED));
  sendPhotos(one.store);
  const two = await addDevice({ code: one.code });
  await until(() => expect(two.store.getRowIds('recipePhotos')).toHaveLength(1));
  await untilEqual(one, two);

  const content = one.store.getMergeableContent();
  one.close();
  const spaceId = 'space-2';
  const moved = await addDevice({
    spaceId,
    fill: (store) => void store.setMergeableContent(content),
  });
  await until(() => expect(moved.state).toEqual(SYNCED));
  const next = await addDevice({ code: moved.code });
  await until(() => expect(next.state).toEqual(SYNCED));
  expect(next.store.getRowIds('recipes')).toEqual(one.store.getRowIds('recipes'));
  expect(next.store.getRowIds('recipePhotos')).toEqual([]);
  expect(photosToSend(moved.store, spaceId, Date.now())).toHaveLength(1);

  sendPhotos(moved.store, spaceId);
  await until(() => expect(next.store.getRowIds('recipePhotos')).toHaveLength(1));
  expect(next.store.getTable('recipePhotos')).toEqual(moved.store.getTable('recipePhotos'));
  // It opens again with an empty relay, and the row that is there is still known to be.
  await moved.open();
  await until(() => expect(moved.state).toEqual(SYNCED));
  expect(photosToSend(moved.store, spaceId, Date.now())).toEqual([]);
});
