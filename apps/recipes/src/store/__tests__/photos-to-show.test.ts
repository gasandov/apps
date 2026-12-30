import { randomUUID } from 'crypto';

import { type AppStore, createAppStore } from '../create-store';
import { placePhoto } from '../photo-places';
import { keepDownloaded, photosToSend, photosToShow, photoToShow } from '../recipe-photos';
import { addRecipe, isPhotoUsed } from '../recipes';
import { pastaInput, testDeps } from './helpers';
import { SPACE } from './sync-helpers';

const NOW = Date.now();
const deps = { newId: () => randomUUID(), now: () => NOW };

function addPhoto(
  store: AppStore,
  recipeId: string,
  { pickedAt = NOW + 1, replacedAt = null, space = SPACE }: Partial<PhotoOptions> = {},
): string {
  const id = randomUUID();
  store.setRow('recipePhotos', id, { recipeId, pickedAt, replacedAt });
  placePhoto(store, id, space);
  return id;
}
type PhotoOptions = Readonly<{ pickedAt: number; replacedAt: number | null; space: string }>;

const photoUriOf = (store: AppStore, id: string) => store.getCell('recipes', id, 'photoUri');

describe('the photos of a whole list', () => {
  it('are none while there are no rows, so nobody looks any further', () => {
    const store = createAppStore();
    addRecipe(store, pastaInput({ photoUri: 'photo:own' }), testDeps());
    expect(photosToShow(store, SPACE).size).toBe(0);
  });

  it('are the same as asking for each recipe, in this space, another one and none', () => {
    const store = createAppStore();
    // The same choices for all, in all their combinations.
    const own = [
      () => '',
      () => `photo:${randomUUID()}`,
      () => 'https://x.test/a.jpg',
      () => 'cloud',
    ];
    const rows: Partial<PhotoOptions>[][] = [
      [{}],
      [{ replacedAt: NOW }],
      [{ pickedAt: NOW - 1 }],
      [{ space: 'other' }],
      [{ pickedAt: NOW - 9 }, { pickedAt: NOW + 9 }],
      [{ replacedAt: NOW }, { space: 'other', pickedAt: NOW + 9 }],
      [{ replacedAt: NOW }, { replacedAt: NOW, space: 'other' }],
    ];
    for (const photoUri of own) {
      for (const photos of rows) {
        const id = addRecipe(store, pastaInput({ photoUri: photoUri() }), deps);
        const [first] = photos.map((photo) => addPhoto(store, id, photo));
        if (photoUri() === 'cloud') store.setCell('recipes', id, 'photoUri', `photo:${first}`);
      }
    }
    for (const space of [SPACE, 'other', undefined]) {
      const map = photosToShow(store, space, NOW);
      expect(map.size).toBe(own.length * rows.length);
      for (const [id, { shown }] of map) {
        expect(shown).toEqual(photoToShow(store, id, space, NOW));
      }
    }
  });

  it('say which ones nobody replaced, in any space, the last one picked first', () => {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput(), deps);
    const early = addPhoto(store, id, { pickedAt: 5 });
    const late = addPhoto(store, id, { pickedAt: 9, space: 'other' });
    addPhoto(store, id, { replacedAt: 7 });
    expect(photosToShow(store, undefined).get(id)).toEqual({ current: [late, early] });
  });

  it('leave out the rows whose recipe is not here yet', () => {
    const store = createAppStore();
    addPhoto(store, 'not here');
    expect(photosToShow(store, SPACE).size).toBe(0);
  });
});

describe('a downloaded photo', () => {
  function open(photoUri = '') {
    const store = createAppStore();
    const id = addRecipe(store, pastaInput({ photoUri }), deps);
    const photoId = addPhoto(store, id, { pickedAt: NOW + 5 });
    const keep = (photo = photoId, space = SPACE) =>
      keepDownloaded(store, id, { photoId: photo, photoUri: `photo:${photo}` }, space);
    return { store, id, photoId, keep };
  }

  it('becomes the own copy of a recipe without one, with the date of its pick', () => {
    const { store, id, photoId, keep } = open();
    keep();
    expect(store.getRow('recipes', id)).toMatchObject({
      photoUri: `photo:${photoId}`,
      photoPickedAt: NOW + 5,
    });
    expect(photoToShow(store, id, SPACE)).toMatchObject({ kind: 'local' });
    expect(photosToSend(store, SPACE, NOW)).toEqual([]);
  });

  it('takes the place of one that is only here, which still goes up', () => {
    const own = randomUUID();
    const { store, id, photoId, keep } = open(`photo:${own}`);
    keep();
    expect(photoUriOf(store, id)).toBe(`photo:${photoId}`);
    expect(photosToSend(store, SPACE, NOW)).toMatchObject([{ photoId: own, recipeId: id }]);
    expect(isPhotoUsed(store, `photo:${own}`)).toBe(true); // So nothing deletes its file.
  });

  it('never takes the place of one that could not go up', () => {
    for (const photoUri of ['photo:old', 'https://x.test/a.jpg']) {
      const { store, id, keep } = open(photoUri);
      keep();
      expect(photoUriOf(store, id)).toBe(photoUri);
    }
  });

  it('takes the place of one that a space has, and only sends that of another one', () => {
    const { store, id, photoId, keep } = open();
    const before = addPhoto(store, id, { pickedAt: 1, replacedAt: 2 });
    const elsewhere = addPhoto(store, id, { pickedAt: 1, replacedAt: 2, space: 'other' });
    store.setCell('recipes', id, 'photoUri', `photo:${elsewhere}`);
    keep();
    expect(photoUriOf(store, id)).toBe(`photo:${photoId}`);
    store.setCell('recipes', id, 'photoUri', `photo:${before}`);
    keep();
    expect(photoUriOf(store, id)).toBe(`photo:${photoId}`);
    expect(photosToSend(store, SPACE, NOW).map((photo) => photo.photoId)).toEqual([elsewhere]);
  });

  it('changes nothing if it came late: another one shows, or it is of another space', () => {
    const { store, id, photoId, keep } = open();
    keep(photoId, 'other');
    expect(photoUriOf(store, id)).toBe('');
    addPhoto(store, id, { pickedAt: NOW + 9 });
    keep();
    expect(photoUriOf(store, id)).toBe('');
    keep('not here');
    expect(photoUriOf(store, id)).toBe('');
  });
});
