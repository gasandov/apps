import { type AppStore, createAppStore } from '@/store/create-store';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

import { removePhotoOnceSaved, updateRecipeAndPhoto } from '../photo-cleanup';

/** A store with one recipe, and the photos deleted from the device. Everything counts as saved. */
function setUp(photoUri: string) {
  const store = createAppStore();
  const deps = testDeps();
  const id = addRecipe(store, pastaInput({ photoUri }), deps);
  const removed: string[] = [];
  const save = (newPhotoUri: string, shownPhoto?: string) =>
    updateRecipeAndPhoto(store, id, pastaInput({ photoUri: newPhotoUri }), {
      shownPhoto,
      now: () => 500,
      removePhoto: (uri) =>
        removePhotoOnceSaved(
          uri,
          store,
          (action) => action(),
          (gone) => removed.push(gone),
        ),
    });
  return { store, deps, id, removed, save };
}

describe('updateRecipeAndPhoto', () => {
  it('removes the photo the recipe has now, also if another tab replaced it', () => {
    const { store, id, removed, save } = setUp('photo:opened-with');
    store.setCell('recipes', id, 'photoUri', 'photo:from-other-tab');
    save('photo:from-this-form');
    expect(store.getCell('recipes', id, 'photoUri')).toBe('photo:from-this-form');
    expect(removed).toEqual(['photo:from-other-tab']);
  });

  it('removes nothing if the photo stays the same', () => {
    const { removed, save } = setUp('photo:a');
    save('photo:a');
    expect(removed).toEqual([]);
  });

  it('never removes a photo that another recipe uses', () => {
    const { store, deps, removed, save } = setUp('photo:shared');
    addRecipe(store, pastaInput({ photoUri: 'photo:shared' }), deps);
    save('');
    expect(removed).toEqual([]);
  });

  describe('with a photo of the cloud', () => {
    const [A, B] = ['a', 'b'].map((letter) => `${letter.repeat(8)}-1111-4111-8111-111111111111`);
    const addRow = (store: AppStore, recipeId: string, photoId = '') =>
      store.setRow('recipePhotos', photoId, { recipeId, pickedAt: 5, replacedAt: null });
    const stateOf = (store: AppStore, id: string) => [
      store.getCell('recipes', id, 'photoUri'),
      store.getCell('recipePhotos', B ?? '', 'replacedAt'),
    ];

    it('never deletes one that waits to go up and that the person was not seeing', () => {
      for (const picked of ['', 'photo:new']) {
        const { store, id, removed, save } = setUp(`photo:${A}`);
        addRow(store, id, B);
        save(picked, `photo:${B}`);
        expect(removed).toEqual([]);
        expect(store.getRow('photosWaiting', A ?? '')).toMatchObject({ recipeId: id });
      }
      // Without a space, the one that they saw goes as always.
      const { store, removed, save } = setUp(`photo:${A}`);
      save('', `photo:${A}`);
      expect(removed).toEqual([`photo:${A}`]);
      expect(store.getRowIds('photosWaiting')).toEqual([]);
    });

    it('leaves one that the person did not touch as it is, whatever is in `photoUri`', () => {
      for (const own of ['', `photo:${A}`, 'photo:only-here']) {
        const { store, id, removed, save } = setUp(own);
        addRow(store, id, B);
        save(`photo:${B}`, `photo:${B}`);
        expect(stateOf(store, id)).toEqual([own, null]);
        expect(removed).toEqual([]);
      }
    });

    it('does not bring back one that another device replaced while the form was open', () => {
      const { store, id, removed, save } = setUp(`photo:${A}`);
      addRow(store, id, A);
      addRow(store, id, B);
      store.setCell('recipes', id, 'photoUri', `photo:${B}`); // As its download leaves it.
      save(`photo:${A}`, `photo:${A}`);
      expect(stateOf(store, id)).toEqual([`photo:${B}`, null]);
      expect(removed).toEqual([]);
    });

    it('does not take away one that arrived while the form was open without any', () => {
      const { store, id, save } = setUp('');
      addRow(store, id, B);
      save('', '');
      expect(stateOf(store, id)).toEqual(['', null]);
    });

    it('takes away the one that the person took away, on every device', () => {
      const { store, id, save } = setUp('');
      addRow(store, id, B);
      save('', `photo:${B}`);
      expect(stateOf(store, id)).toEqual(['', 500]);
    });

    it('puts the one that the person picks', () => {
      const { store, id, save } = setUp('');
      addRow(store, id, B);
      save('photo:new', `photo:${B}`);
      expect(stateOf(store, id)).toEqual(['photo:new', null]);
    });
  });
});
