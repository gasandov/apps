import type { AppStore } from '@/store/create-store';
import type { DeviceStorage } from '@/store/device-storage';
import { isPhotoUsed, type RecipeInput, updateRecipe } from '@/store/recipes';

import { photoToDelete } from './photo-files';

/**
 * Deletes a photo that a recipe just stopped using, but only once that change
 * is saved. Until then the saved recipe still points at the photo, and would
 * lose it on the next launch. A photo in use again by then is kept.
 */
export function removePhotoOnceSaved(
  uri: string,
  store: AppStore,
  whenSaved: DeviceStorage['whenSaved'],
  removePhoto: (uri: string) => void,
): void {
  whenSaved(() => {
    if (!isPhotoUsed(store, uri)) {
      removePhoto(uri);
    }
  });
}

/**
 * Saves an edited recipe and removes the photo it had until now. That may not be
 * the one the form opened with: another tab may have replaced it meanwhile.
 */
export function updateRecipeAndPhoto(
  store: AppStore,
  recipeId: string,
  input: RecipeInput,
  removePhoto: (uri: string) => void,
): void {
  const previous = store.getCell('recipes', recipeId, 'photoUri') ?? '';
  updateRecipe(store, recipeId, input);
  const replaced = photoToDelete(previous, input.photoUri ?? '');
  if (replaced !== undefined) {
    removePhoto(replaced);
  }
}
