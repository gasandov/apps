import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

import type { CloudPhotos, MissingState, PhotoDetail } from '@/lib/cloud-photos/cloud-photos';
import { photosToRecover, type ReplacedPhoto } from '@/store/recipe-photos';

/** Filled by CloudPhotosProvider. Without it, each recipe shows only its own `photoUri`. */
export const CloudPhotosContext = createContext<CloudPhotos | undefined>(undefined);

const noWatch = () => () => undefined;

const NO_PHOTOS: readonly ReplacedPhoto[] = [];

/** `read` must give the same value until something changes, so a list has to be a kept one. */
function useCloudPhotos<Value extends string | number | boolean | readonly ReplacedPhoto[]>(
  read: (photos?: CloudPhotos) => Value,
): Value {
  const photos = useContext(CloudPhotosContext);
  const readNow = () => read(photos);
  return useSyncExternalStore(photos?.watch ?? noWatch, readNow, readNow);
}

/** The URI of the photo that a recipe shows, or '' for none. `photoUri` is this device's own. */
export const useShownPhoto = (recipeId: string, photoUri: string): string =>
  useCloudPhotos((photos) => photos?.uriOf(recipeId, photoUri) ?? photoUri);

/** Whether photos of this device stay only here because no more fit in the cloud. */
export const useIsPhotoSpaceFull = (): boolean =>
  useCloudPhotos((photos) => photos?.isFull() ?? false);

/** How many photos are only on this device; 0 while they are just going up. */
export const usePhotosLeft = (): number => useCloudPhotos((photos) => photos?.photosLeft() ?? 0);

/** `useShownPhoto` for the recipe's screen, which brings the full photo while it is open. */
export function useOpenPhoto(
  recipeId: string,
  photoUri: string,
): Readonly<{ uri: string; detail: PhotoDetail }> {
  const photos = useContext(CloudPhotosContext);
  useEffect(() => photos?.open(recipeId), [photos, recipeId]);
  return {
    uri: useShownPhoto(recipeId, photoUri),
    detail: useCloudPhotos((all) => all?.detailOf(recipeId, photoUri) ?? 'full'),
  };
}

/** The full photos of the space that this device lacks. Brings them all while `isAsked`. */
export function useMissingPhotos(
  isAsked = false,
): Readonly<{ count: number; state: MissingState }> {
  const photos = useContext(CloudPhotosContext);
  useEffect(() => (isAsked ? photos?.bringMissing() : undefined), [photos, isAsked]);
  return {
    count: useCloudPhotos((all) => all?.countMissing() ?? 0),
    state: useCloudPhotos((all) => all?.missingState() ?? 'stuck'),
  };
}

/** The photos that a recipe had and that can still be recovered, the last one first. */
export function usePreviousPhotos(recipeId: string, today: Date): readonly ReplacedPhoto[] {
  const photos = useCloudPhotos((all) => all?.replacedOf(recipeId) ?? NO_PHOTOS);
  return photosToRecover(photos, today.getTime());
}

/** Whether any recipe has some of `usePreviousPhotos`. */
export const useHasPreviousPhotos = (): boolean =>
  useCloudPhotos((all) => all?.hasReplaced() ?? false);

/** One of `usePreviousPhotos`, whose thumbnail comes while this is on screen. '' until it is here. */
export function usePreviousPhoto(photoId: string): Readonly<{ uri: string; isComing: boolean }> {
  const photos = useContext(CloudPhotosContext);
  useEffect(() => photos?.preview(photoId), [photos, photoId]);
  return {
    uri: useCloudPhotos((all) => all?.previewOf(photoId) ?? ''),
    isComing: useCloudPhotos((all) => all?.isPreviewComing(photoId) ?? false),
  };
}
