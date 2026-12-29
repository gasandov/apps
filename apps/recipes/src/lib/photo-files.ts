/** Longest side, in pixels, of a kept photo: sharp on any phone, yet quick to load. */
export const PHOTO_MAX_SIDE = 1600;

/**
 * Longest side, in pixels, of a kept photo's thumbnail, shown in the recipe
 * grid: sharp in a half-screen card on a 3x phone, and about a tenth of the
 * full photo's weight, so the grid scrolls smoothly.
 */
export const THUMBNAIL_MAX_SIDE = 600;

/** Which copy of a kept photo to show: 'thumbnail' for small cards such as the recipe grid. */
export type PhotoSize = 'full' | 'thumbnail';

/**
 * The size to draw a photo at so its longest side is at most `maxSide`,
 * keeping its proportions. Photos that already fit keep their size.
 */
export function fitWithin(
  width: number,
  height: number,
  maxSide: number,
): Readonly<{ width: number; height: number }> {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Prefix of a photo kept on this device. The rest is its key: a file name in
 * the app's photo folder on phones, an IndexedDB key on web. Only the key is
 * saved, because the full path to the app's folder can change (iOS moves it
 * on app updates and restores).
 */
export const KEPT_PHOTO_PREFIX = 'photo:';

/**
 * A kept photo's key: letters, digits and dashes (a UUID), with ".jpg" on
 * phones. Nothing else is accepted, so a URI such as "photo:../x" (one day
 * maybe from another device, through sync) can never reach outside the
 * photo folder.
 */
const KEPT_PHOTO_KEY = /^[\w-]+(\.jpg)?$/;

/** The key of a kept photo, or undefined if the URI isn't one. */
export function keptPhotoKey(uri: string): string | undefined {
  if (!uri.startsWith(KEPT_PHOTO_PREFIX)) {
    return undefined;
  }
  const key = uri.slice(KEPT_PHOTO_PREFIX.length);
  return KEPT_PHOTO_KEY.test(key) ? key : undefined;
}

const PHOTO_ID = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:\.jpg)?$/;

/** The id of a kept photo, the same on all devices once it is in the cloud. Undefined for anything else. */
export function photoIdOf(uri: string): string | undefined {
  return PHOTO_ID.exec(keptPhotoKey(uri) ?? '')?.[1];
}

/**
 * The key of a kept photo's thumbnail, stored next to the photo:
 * "3f2b.jpg" -> "3f2b.thumb.jpg" (phone file), "3f2b" -> "3f2b.thumb" (web).
 */
export function thumbnailKey(key: string): string {
  return key.endsWith('.jpg') ? `${key.slice(0, -'.jpg'.length)}.thumb.jpg` : `${key}.thumb`;
}

/** What a kept file is, by its key: which photo in the cloud it would be, and which of its two files. */
export function photoOfKey(
  key: string,
): Readonly<{ photoId: string; size: PhotoSize }> | undefined {
  const full = key.replace(/\.thumb(?=(\.jpg)?$)/, '');
  const photoId = photoIdOf(`${KEPT_PHOTO_PREFIX}${full}`);
  return photoId === undefined ? undefined : { photoId, size: full === key ? 'full' : 'thumbnail' };
}

/**
 * Whether a photo still has to be kept before saving. Kept photos, no photo,
 * and links to the web (such as an imported photo) are saved as they are.
 */
export function needsKeeping(uri: string): boolean {
  return uri !== '' && keptPhotoKey(uri) === undefined && !/^https?:\/\//i.test(uri);
}

/**
 * The kept photo to delete after a recipe is saved with `next` in place of
 * `previous`, or undefined when nothing must go.
 */
export function photoToDelete(previous: string, next: string): string | undefined {
  return previous !== next && keptPhotoKey(previous) !== undefined ? previous : undefined;
}

/**
 * What to keep for a recipe's photo when it is saved. Usually the photo itself,
 * but another tab may have deleted it, along with the recipe or for a new
 * photo. Then it is `shown`, the copy the open form still shows, if there is one.
 */
export function photoToKeep(
  uri: string,
  { isUsed, shown }: Readonly<{ isUsed: boolean; shown?: string }>,
): string {
  const isGone = keptPhotoKey(uri) !== undefined && !isUsed;
  return isGone && shown !== undefined && shown !== '' ? shown : uri;
}
