import { createAppStore } from '@/store/create-store';
import { addRecipe } from '@/store/recipes';
import { pastaInput, testDeps } from '@/store/__tests__/helpers';

import { removePhotoOnceSaved, updateRecipeAndPhoto } from '../photo-cleanup';

/** A store with one recipe, and the photos deleted from the device. Everything counts as saved. */
function setUp(photoUri: string) {
  const store = createAppStore();
  const deps = testDeps();
  const id = addRecipe(store, pastaInput({ photoUri }), deps);
  const removed: string[] = [];
  const save = (newPhotoUri: string) =>
    updateRecipeAndPhoto(store, id, pastaInput({ photoUri: newPhotoUri }), (uri) =>
      removePhotoOnceSaved(
        uri,
        store,
        (action) => action(),
        (gone) => removed.push(gone),
      ),
    );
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
});
