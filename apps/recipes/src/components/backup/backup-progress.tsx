import { View } from 'react-native';

import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';

type BackupProgressProps = Readonly<{ label: string; percent: number }>;

/** How far making, reading or restoring a backup is. */
export function BackupProgress({ label, percent }: BackupProgressProps) {
  return (
    <>
      <View
        accessible // Phones skip a view that isn't.
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <View className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </View>
      <Text className="text-muted-foreground" aria-hidden>
        {es.backup.percent(percent)}
      </Text>
    </>
  );
}
