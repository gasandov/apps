import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { BackupDialog } from '@/components/backup/backup-dialog';
import { MissingPhotosDialog } from '@/components/backup/missing-photos-dialog';
import { CardButton } from '@/components/card-button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { useMissingPhotos } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';
import { appBackup } from '@/lib/backup/app-backup';
import type { StorageStatus } from '@/store/device-storage';
import { useAppStore } from '@/store/store-provider';

/** The part of the storage card that makes a backup and restores one. */
export function BackupSection({ status }: Readonly<{ status: StorageStatus }>) {
  const strings = es.backup;
  const store = useAppStore();
  // Nothing is being saved: the connection may be gone when the person needs it, and
  // reloading the app to load it then would lose the recipes.
  const isAtRisk = status !== 'ok';
  const { count, state } = useMissingPhotos();
  const [isAsking, setIsAsking] = useState(false);
  useEffect(() => {
    if (isAtRisk) {
      appBackup.prepare();
    }
  }, [isAtRisk]);
  // The store has only what was added since the app opened: it would look like a whole backup.
  if (status === 'memoryOnly') {
    return (
      <>
        <Text>{strings.unreadableStorage}</Text>
        <Text>{strings.restoreElsewhere}</Text>
      </>
    );
  }
  const isRefused = status === 'refused';
  return (
    <>
      <Text>{isRefused ? strings.refusedSave : strings.intro}</Text>
      <Text className="text-muted-foreground">{strings.notIncluded}</Text>
      <HStack space="md" className="flex-wrap">
        <CardButton
          label={strings.save}
          onPress={
            count > 0 && state === 'ready'
              ? () => setIsAsking(true)
              : () => void appBackup.make(store)
          }
        />
        {isRefused ? null : <CardButton label={strings.restore} onPress={appBackup.startRestore} />}
      </HStack>
      {isRefused ? <Text>{strings.refusedStorage}</Text> : null}
      <MissingPhotosDialog
        visible={isAsking}
        onClose={() => setIsAsking(false)}
        onMake={() => void appBackup.make(store)}
      />
      <BackupDialog isWeb={Platform.OS === 'web'} status={status} />
    </>
  );
}
