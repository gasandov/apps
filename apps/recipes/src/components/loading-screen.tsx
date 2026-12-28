import { ActivityIndicator, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import { es } from '@/i18n/es';

/** Shown while the app starts (fonts, saved data), if the splash is gone by then. */
export function LoadingScreen() {
  const primary = useCSSVariable('--color-primary');
  return (
    <View
      className="flex-1 items-center justify-center bg-background"
      role="progressbar"
      aria-label={es.loading}
    >
      {typeof primary === 'string' ? <ActivityIndicator size="large" color={primary} /> : null}
    </View>
  );
}
