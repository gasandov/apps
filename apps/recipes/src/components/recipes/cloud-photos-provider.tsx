import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { useMembership } from '@/hooks/use-membership';
import { appPhotoClient } from '@/lib/cloud-photos/app-photo-client';
import {
  type CloudPhotos,
  createCloudPhotos,
  type PhotoDetail,
} from '@/lib/cloud-photos/cloud-photos';
import { devicePhotos } from '@/lib/cloud-photos/device-photos';
import { appMembership } from '@/lib/sync/app-membership';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';
import { useSync } from '@/sync/sync-provider';

/** Without it, each recipe shows only its own `photoUri`. */
const CloudPhotosContext = createContext<CloudPhotos | undefined>(undefined);

/** Brings the photos that other devices picked (task S8.4). Use it once, inside AppSync. */
export function CloudPhotosProvider({ children }: Readonly<PropsWithChildren>) {
  const store = useAppStore();
  const { whenSaved } = useDeviceStorage();
  const membership = useMembership();
  const isSynced = useSync().state.status === 'synced';
  const [photos] = useState(() => createCloudPhotos({ store, whenSaved, device: devicePhotos }));
  const spaceId = membership.status === 'member' ? membership.id : undefined;
  const access = membership.status === 'member' ? membership.access : undefined;

  useEffect(() => photos.start(), [photos]);
  useEffect(() => photos.enter(spaceId), [photos, spaceId]);
  useEffect(
    () =>
      isSynced && spaceId !== undefined
        ? photos.connect({
            async ask(file, signal) {
              const token = appMembership.tokenOf(spaceId);
              return token === undefined
                ? { error: 'revoked' }
                : appPhotoClient.download(token, file, signal);
            },
            serverNow: () => access?.serverNow?.(),
          })
        : undefined,
    [photos, spaceId, access, isSynced],
  );

  return <CloudPhotosContext value={photos}>{children}</CloudPhotosContext>;
}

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
