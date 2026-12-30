import { type PropsWithChildren, useEffect, useState } from 'react';

import { CloudPhotosContext } from '@/hooks/use-shown-photo';
import { useMembership } from '@/hooks/use-membership';
import { appPhotoClient } from '@/lib/cloud-photos/app-photo-client';
import { createCloudPhotos } from '@/lib/cloud-photos/cloud-photos';
import { devicePhotos } from '@/lib/cloud-photos/device-photos';
import { appMembership } from '@/lib/sync/app-membership';
import { isUpToDate } from '@/lib/sync/sync-problem';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';
import { useSync, useUpToDate } from '@/sync/sync-provider';

/**
 * Brings the photos that other devices picked, and sends those of this one (task S8). Use it once,
 * inside AppSync.
 */
export function CloudPhotosProvider({ children }: Readonly<PropsWithChildren>) {
  const store = useAppStore();
  const { whenSaved } = useDeviceStorage();
  const membership = useMembership();
  const { state } = useSync();
  // A space full of recipes still gives its photos, and whoever leaves it needs them all first.
  const mayDownload =
    state.status === 'synced' || (state.status === 'stopped' && state.reason === 'spaceFull');
  const isSettled = isUpToDate(state);
  const [photos] = useState(() => createCloudPhotos({ store, whenSaved, device: devicePhotos }));
  const spaceId = membership.status === 'member' ? membership.id : undefined;
  const access = membership.status === 'member' ? membership.access : undefined;

  /** Of the last connection in which the server said that this device has everything. */
  const [room, setRoom] = useState<Readonly<{ spaceId: string; hasRoom: () => boolean }>>();
  useUpToDate((_isStillUpToDate, hasRoom) => {
    if (spaceId !== undefined) {
      setRoom({ spaceId, hasRoom });
    }
  });

  useEffect(() => photos.start(), [photos]);
  useEffect(() => photos.enter(spaceId), [photos, spaceId]);
  useEffect(
    () =>
      mayDownload && spaceId !== undefined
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
    [photos, spaceId, access, mayDownload],
  );

  // Only while no recipe waits to go up or to be saved: they always go first.
  useEffect(
    () =>
      isSettled && spaceId !== undefined && room?.spaceId === spaceId
        ? photos.upload({
            spaceId,
            hasRoom: room.hasRoom,
            async send(photoId, files, signal) {
              const token = appMembership.tokenOf(spaceId);
              return token === undefined
                ? 'revoked'
                : appPhotoClient.upload(token, photoId, files, signal);
            },
            serverNow: () => access?.serverNow?.(),
          })
        : undefined,
    [photos, spaceId, access, isSettled, room],
  );

  return <CloudPhotosContext value={photos}>{children}</CloudPhotosContext>;
}
