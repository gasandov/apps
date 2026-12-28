import { Platform } from 'react-native';

import { BackupDialog } from '@/components/backup/backup-dialog';
import { CardButton } from '@/components/card-button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { appBackup } from '@/lib/backup/app-backup';
import type { StorageStatus } from '@/store/device-storage';
import { useAppStore } from '@/store/store-provider';

/** The part of the storage card that makes a backup and restores one. */
export function BackupSection({ status }: Readonly<{ status: StorageStatus }>) {
  const strings = es.backup;
  const store = useAppStore();
  // The store has only what was added since the app opened: it would look like a whole backup.
  if (status === 'memoryOnly') {
    return <Text>{strings.unreadableStorage}</Text>;
  }
  const isRefused = status === 'refused';
  return (
    <>
      <Text>{isRefused ? strings.refusedSave : strings.intro}</Text>
      <Text className="text-muted-foreground">{strings.notIncluded}</Text>
      <HStack space="md" className="flex-wrap">
        <CardButton label={strings.save} onPress={() => void appBackup.make(store)} />
        {isRefused ? null : <CardButton label={strings.restore} onPress={appBackup.startRestore} />}
      </HStack>
      {isRefused ? <Text>{strings.refusedStorage}</Text> : null}
      <BackupDialog isWeb={Platform.OS === 'web'} />
    </>
  );
}
