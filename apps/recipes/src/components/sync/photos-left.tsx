import { Text } from '@/components/ui/text';
import { useMembership } from '@/hooks/use-membership';
import { useIsPhotoSpaceFull, usePhotosLeft } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';
import { isOut } from '@/lib/sync/sync-problem';
import { useSync } from '@/sync/sync-provider';

/**
 * How many photos are only on this device, once it takes more than a moment to send them. By itself,
 * so that only this is drawn again after each photo.
 */
export function PhotosLeft() {
  const count = usePhotosLeft();
  const isFull = useIsPhotoSpaceFull();
  const membership = useMembership();
  const { state } = useSync();
  // Out of the space nothing will go up, and the card says how to come back.
  if (count === 0 || membership.status !== 'member' || membership.isMoving || isOut(state)) {
    return null;
  }
  return <Text>{isFull ? es.sync.photosDoNotFit(count) : es.sync.photosLeft(count)}</Text>;
}
