import { type PropsWithChildren, useEffect, useState } from 'react';

import { CloudPhotosContext } from '@/hooks/use-shown-photo';
import { useMembership } from '@/hooks/use-membership';
import { appPhotoClient } from '@/lib/cloud-photos/app-photo-client';
import { createCloudPhotos } from '@/lib/cloud-photos/cloud-photos';
import { devicePhotos } from '@/lib/cloud-photos/device-photos';
import { appMembership } from '@/lib/sync/app-membership';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';
import { useSync } from '@/sync/sync-provider';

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
