import type { AppStore } from './create-store';
import { allCells, type StampedStore } from './mergeable-stamps';
import { isRelay, type Relay, spaceIdOf } from './relay';

/**
 * Which space has each photo (decision 0034). A row of `recipePhotos` says that a photo is in the
 * cloud, and a device takes its rows along when it changes spaces, but the photos don't go with them.
 * So the row of a photo goes to a space only once this device knows that the photo is there: the
 * server took it (204), or the row came from that space. Otherwise nobody would upload it again, and
 * the only copy would look safe to replace.
 *
 * Each device notes it for itself in `photoPlaces`, with the space's `spaceId`.
 */

/** The cells of a photo's row with their times. Undefined if it never had one; deleted ones do. */
export const photoCells = (store: StampedStore, photoId: string) =>
  allCells(store, { recipePhotos: { [photoId]: true } }).recipePhotos?.[photoId];

/** Whether the space has this photo and its row, or had them and they were deleted. */
export const isPhotoIn = (store: AppStore, photoId: string, spaceId: string | undefined): boolean =>
  isPlacedIn(store, photoId, spaceId) &&
  (store.hasRow('recipePhotos', photoId) || photoCells(store, photoId) !== undefined);

const isPlacedIn = (store: StampedStore, photoId: string, spaceId: string | undefined) =>
  spaceId !== undefined && store.getCell('photoPlaces', photoId, 'space') === spaceId;

/** Whether a row that the relay `to` doesn't have must stay out of its space. */
export const isPhotoHeld = (from: StampedStore, to: StampedStore, photoId: string): boolean =>
  isRelay(to) && !isPlacedIn(from, photoId, spaceIdOf(to));

/** Notes that the server has the photo. */
export function placePhoto(store: AppStore, photoId: string, spaceId: string): void {
  store.setCell('photoPlaces', photoId, 'space', spaceId);
}

/** Notes the photos whose rows the relay has: nothing of this device goes there before its photo. */
export function noteArrivedPhotos(store: AppStore, relay: Relay): void {
  const spaceId = spaceIdOf(relay);
  if (spaceId === undefined) {
    return;
  }
  const { recipePhotos } = relay.getMergeableRowHashes({ recipePhotos: -1 }); // No hash is -1: gets all.
  const arrived = Object.keys(recipePhotos ?? {}).filter((id) => !isPlacedIn(store, id, spaceId));
  if (arrived.length > 0) {
    store.transaction(() => arrived.forEach((id) => placePhoto(store, id, spaceId)));
  }
}
