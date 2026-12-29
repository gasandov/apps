import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';

import type { CloudPhotos, PhotoDetail } from '@/lib/cloud-photos/cloud-photos';

/** Filled by CloudPhotosProvider. Without it, each recipe shows only its own `photoUri`. */
export const CloudPhotosContext = createContext<CloudPhotos | undefined>(undefined);

const noWatch = () => () => undefined;

function useCloudPhotos<Value extends string>(read: (photos?: CloudPhotos) => Value): Value {
  const photos = useContext(CloudPhotosContext);
  const readNow = () => read(photos);
  return useSyncExternalStore(photos?.watch ?? noWatch, readNow, readNow);
}

/** The URI of the photo that a recipe shows, or '' for none. `photoUri` is this device's own. */
export const useShownPhoto = (recipeId: string, photoUri: string): string =>
  useCloudPhotos((photos) => photos?.uriOf(recipeId, photoUri) ?? photoUri);

/** The same for the recipe's screen, which brings the full photo while it is open. */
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
