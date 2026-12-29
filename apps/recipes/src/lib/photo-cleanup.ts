import type { AppStore } from '@/store/create-store';
import type { DeviceStorage } from '@/store/device-storage';
import { photoCells } from '@/store/photo-places';
import { rememberUnsent, removePhotos } from '@/store/recipe-photos';
import { isPhotoUsed, type RecipeInput, updateRecipe } from '@/store/recipes';

import { photoIdOf, photoToDelete } from './photo-files';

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

/** Whether a photo is in the cloud, or was. */
export function isCloudPhoto(store: AppStore, uri: string): boolean {
  const id = photoIdOf(uri);
  return id !== undefined && photoCells(store, id) !== undefined;
}

type EditOptions = Readonly<{
  removePhoto: (uri: string) => void;
  /** The photo that the form opened with, which may be one of the cloud and not in `photoUri`. */
  shownPhoto?: string;
  /** The server's clock, for a photo of the cloud that the person takes away. */
  now?: () => number;
  /** The space of this device, if it is in one. */
  spaceId?: string;
}>;

/**
 * Saves an edited recipe and removes the photo it had until now. That may not be
 * the one the form opened with: another tab may have replaced it meanwhile.
 *
 * With a photo of the cloud, one that the person didn't touch stays as it is now, as another
 * device may have changed it meanwhile. One that they took away goes on every device.
 */
export function updateRecipeAndPhoto(
  store: AppStore,
  recipeId: string,
  input: RecipeInput,
  { removePhoto, shownPhoto = '', now = Date.now, spaceId }: EditOptions,
): void {
  const previous = store.getCell('recipes', recipeId, 'photoUri') ?? '';
  const picked = input.photoUri ?? '';
  const isOfCloud = isCloudPhoto(store, shownPhoto) || isCloudPhoto(store, previous);
  const photoUri = isOfCloud && picked === shownPhoto ? previous : picked;
  rememberUnsent(store, recipeId, { spaceId, shownUri: shownPhoto, now: now() }, () => {
    updateRecipe(store, recipeId, { ...input, photoUri });
  });
  if (picked === '' && shownPhoto !== '') {
    removePhotos(store, recipeId, now());
  }
  const replaced = photoToDelete(previous, photoUri);
  if (replaced !== undefined && !isPhotoUsed(store, replaced)) {
    removePhoto(replaced);
  }
}
