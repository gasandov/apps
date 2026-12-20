import { ActivityIndicator, View } from 'react-native';
import { withUniwind } from 'uniwind';

import { es } from '@/i18n/es';

const ThemedActivityIndicator = withUniwind(ActivityIndicator);

/** Shown while the app starts (fonts, saved data), so the page is never blank. */
export function LoadingScreen() {
  return (
    <View
      className="flex-1 items-center justify-center bg-background"
      role="progressbar"
      aria-label={es.loading}
    >
      <ThemedActivityIndicator size="large" colorClassName="accent-primary" />
    </View>
  );
}
