import { getPhoto, hasPhoto, listPhotoKeys, putPhoto } from '../photo-db.web';
import { KEPT_PHOTO_PREFIX, photoOfKey, thumbnailKey } from '../photo-files';
import { removePhoto } from '../photo-storage.web';

import type { PhotoFile } from './client';
import type { DevicePhotos } from './cloud-photos';

const uriOf = (photoId: string) => `${KEPT_PHOTO_PREFIX}${photoId}`;
const keyOf = ({ photoId, size }: PhotoFile) => (size === 'full' ? photoId : thumbnailKey(photoId));

/** The photos in the browser's photo database, where those of this device are too. */
export const devicePhotos: DevicePhotos = {
  uriOf,
  list: async () => (await listPhotoKeys()).flatMap((key) => photoOfKey(key) ?? []),
  isKept: (file) => hasPhoto(keyOf(file)),
  keep: (file, bytes) => putPhoto(keyOf(file), new Blob([bytes], { type: 'image/jpeg' })),
  async read(file) {
    const photo = await getPhoto(keyOf(file));
    return photo && new Uint8Array(await photo.arrayBuffer());
  },
  remove: (photoId) => removePhoto(uriOf(photoId)),
  /** The other tabs want the same photos, in the same order. Old browsers download them twice. */
  inTurn: (file, signal, action) =>
    typeof navigator.locks === 'undefined'
      ? action()
      : navigator.locks.request(`recipes-photo-${keyOf(file)}`, { signal }, action),
};
