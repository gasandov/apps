import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, type ImageRef, SaveFormat } from 'expo-image-manipulator';

import {
  fitWithin,
  KEPT_PHOTO_PREFIX,
  keptPhotoKey,
  needsKeeping,
  PHOTO_MAX_SIDE,
  THUMBNAIL_MAX_SIDE,
  thumbnailKey,
} from './photo-files';
import { newId } from './uuid';

const JPEG_QUALITY = 0.8;

export function photoFolder(): Directory {
  return new Directory(Paths.document, 'photos');
}

/** The file of a kept photo, or undefined if the URI isn't one. */
export function keptPhotoFile(uri: string): File | undefined {
  const key = keptPhotoKey(uri);
  return key === undefined ? undefined : new File(photoFolder(), key);
}

/** The file of a kept photo's thumbnail, or undefined if the URI isn't a kept photo. */
export function keptThumbnailFile(uri: string): File | undefined {
  const key = keptPhotoKey(uri);
  return key === undefined ? undefined : new File(photoFolder(), thumbnailKey(key));
}

/** Draws an image with its longest side at most `maxSide` and saves it as a JPEG in the cache. */
async function saveShrunk(original: ImageRef, maxSide: number): Promise<File> {
  const resized = await ImageManipulator.manipulate(original)
    .resize(fitWithin(original.width, original.height, maxSide))
    .renderAsync();
  try {
    const saved = await resized.saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
    return new File(saved.uri);
  } finally {
    resized.release();
  }
}

/** Shrinks a photo to PHOTO_MAX_SIDE, and makes its grid thumbnail, as JPEGs in the cache. */
async function shrink(uri: string): Promise<Readonly<{ photo: File; thumbnail: File }>> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  try {
    return {
      photo: await saveShrunk(original, PHOTO_MAX_SIDE),
      thumbnail: await saveShrunk(original, THUMBNAIL_MAX_SIDE),
    };
  } finally {
    original.release();
  }
}

/**
 * Keeps a picked photo for good. The picker hands back a full-size file in
 * the cache, which the system may clear, so the photo is shrunk to a JPEG and
 * moved into the app's photo folder. Returns the URI to save with the recipe
 * ("photo:<file name>"); see `needsKeeping` for URIs that come back unchanged.
 */
export async function keepPhoto(uri: string): Promise<string> {
  if (!needsKeeping(uri)) {
    return uri;
  }
  const { photo, thumbnail } = await shrink(uri);
  return moveToFolder(photo, thumbnail);
}

/** Moves a photo and its thumbnail from the cache to the photo folder. Returns the photo's URI. */
async function moveToFolder(photo: File, thumbnail: File): Promise<string> {
  const folder = photoFolder();
  folder.create({ intermediates: true, idempotent: true });
  const name = `${newId()}.jpg`;
  // The thumbnail goes first: a photo is only kept once both files are in place.
  const kept = `${KEPT_PHOTO_PREFIX}${name}`;
  try {
    await thumbnail.move(new File(folder, thumbnailKey(name)));
    await photo.move(new File(folder, name));
  } catch (error) {
    removePhoto(kept); // Leave no half-kept photo behind.
    throw error;
  }
  return kept;
}

/** The bytes of a kept photo, to put it in a backup. Undefined if it isn't on this device. */
export async function readPhoto(uri: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const file = keptPhotoFile(uri);
  return file?.exists === true ? file.bytes() : undefined;
}

/**
 * Keeps a photo of a backup as it is, since it was already shrunk, and makes its
 * thumbnail. Returns its new URI, or undefined if it can't be shown. Rejects if
 * it can't be saved.
 */
export async function restorePhoto(bytes: Uint8Array<ArrayBuffer>): Promise<string | undefined> {
  const photo = new File(Paths.cache, `${newId()}.jpg`);
  const cachedUri = photo.uri; // Moving the file changes its own.
  try {
    photo.create();
    await photo.write(bytes);
    const original = await ImageManipulator.manipulate(photo.uri)
      .renderAsync()
      .catch(() => undefined);
    if (original === undefined) {
      return undefined;
    }
    try {
      return await moveToFolder(photo, await saveShrunk(original, THUMBNAIL_MAX_SIDE));
    } finally {
      original.release();
    }
  } finally {
    deleteIfExists(new File(cachedUri));
  }
}

/** Deletes a kept photo and its thumbnail, once no recipe uses them. A failure only leaves stray files. */
export function removePhoto(uri: string): void {
  for (const file of [keptPhotoFile(uri), keptThumbnailFile(uri)]) {
    if (file !== undefined) {
      deleteIfExists(file);
    }
  }
}

/** Nothing depends on the file any more, so a failure doesn't matter. */
export function deleteIfExists(file: File): void {
  try {
    if (file.exists) {
      file.delete();
    }
  } catch {
    // It stays as a stray file.
  }
}

/** Picked photos are cache files the system clears, so there is nothing to free. */
export function releasePickedPhoto(_uri: string): void {}
