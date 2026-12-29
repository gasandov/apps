import { File, Paths } from 'expo-file-system';

import { KEPT_PHOTO_PREFIX, photoOfKey } from '../photo-files';
import {
  deleteIfExists,
  keptPhotoFile,
  keptThumbnailFile,
  photoFolder,
  removePhoto,
} from '../photo-storage';
import { newId } from '../uuid';

import type { PhotoFile } from './client';
import type { DevicePhotos } from './cloud-photos';

const uriOf = (photoId: string) => `${KEPT_PHOTO_PREFIX}${photoId}.jpg`;

function fileOf({ photoId, size }: PhotoFile): File {
  const file = (size === 'full' ? keptPhotoFile : keptThumbnailFile)(uriOf(photoId));
  if (file === undefined) {
    throw new Error('That is not the id of a photo');
  }
  return file;
}

/** The photos in the app's photo folder, where those of this device are too. */
export const devicePhotos: DevicePhotos = {
  uriOf,
  async list() {
    const folder = photoFolder();
    return folder.exists ? folder.list().flatMap(({ name }) => photoOfKey(name) ?? []) : [];
  },
  isKept: async (file) => fileOf(file).exists,
  async keep(file, bytes) {
    photoFolder().create({ intermediates: true, idempotent: true });
    const target = fileOf(file);
    const part = new File(Paths.cache, `${newId()}.jpg`);
    const partUri = part.uri; // Moving the file changes its own.
    try {
      part.create();
      await part.write(bytes);
      await part.move(target); // In one step, so a photo is never there by halves.
    } finally {
      deleteIfExists(new File(partUri));
    }
  },
  async read(file) {
    const kept = fileOf(file);
    return kept.exists ? kept.bytes() : undefined;
  },
  remove: (photoId) => removePhoto(uriOf(photoId)),
  inTurn: (_file, _signal, action) => action(), // There are no tabs.
};
