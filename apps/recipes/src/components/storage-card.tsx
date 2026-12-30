import { Platform } from 'react-native';

import { BackupSection } from '@/components/backup/backup-section';
import { Icon } from '@/components/icon';
import { PhotosLeft } from '@/components/sync/photos-left';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useMembership } from '@/hooks/use-membership';
import { useSpaceUse } from '@/hooks/use-space-use';
import { es } from '@/i18n/es';
import { isSpaceLow, roundSpace } from '@/lib/space-use';
import { textOfStorage } from '@/lib/sync/sync-view';
import { useStorageStatus } from '@/store/store-provider';
import { useSync } from '@/sync/sync-provider';

/**
 * The Ajustes card that says where recipes are stored, what deletes them and the space they
 * use, and makes and restores backups.
 */
export function StorageCard() {
  const strings = es.deviceStorage;
  const status = useStorageStatus();
  const spaceUse = useSpaceUse();
  const { state } = useSync();
  const membership = useMembership();
  // Nothing is being stored then: the banner on every screen says so, and only a copy can help.
  if (status === 'refused' || status === 'memoryOnly') {
    return (
      <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
        <Heading size="lg">{strings.section}</Heading>
        <BackupSection status={status} />
      </VStack>
    );
  }
  const { where, loss } = textOfStorage(membership, state, Platform.OS === 'web');
  return (
    <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
      <Heading size="lg">{strings.section}</Heading>
      <Text>{where}</Text>
      <Text className="text-muted-foreground">{loss}</Text>
      <PhotosLeft />
      {spaceUse ? <Text>{strings.used(roundSpace(spaceUse.usedBytes))}</Text> : null}
      {spaceUse && isSpaceLow(spaceUse) ? (
        <HStack space="md" className="items-center" role="status">
          <Icon name="triangle-exclamation" size={20} colorClassName="accent-highlight" />
          <VStack className="flex-1">
            <Text bold>{strings.lowSpace.title}</Text>
            <Text size="sm">{strings.lowSpace.message}</Text>
          </VStack>
        </HStack>
      ) : null}
      <BackupSection status={status} />
    </VStack>
  );
}
