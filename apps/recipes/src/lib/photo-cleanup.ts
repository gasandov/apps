import type { AppStore } from '@/store/create-store';
import type { DeviceStorage } from '@/store/device-storage';
import { isPhotoUsed } from '@/store/recipes';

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
