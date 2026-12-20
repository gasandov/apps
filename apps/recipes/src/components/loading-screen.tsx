import { useSyncExternalStore } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useCSSVariable } from 'uniwind';

import { es } from '@/i18n/es';

const noSubscription = () => () => {};

/**
 * False on the server and while the client hydrates, true after: lets a
 * component render something only in the browser without a hydration mismatch.
 */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

/** Shown while the app starts (fonts, saved data), so the page is never blank. */
export function LoadingScreen() {
  const primary = useCSSVariable('--color-primary');
  // The static web build renders this screen on the server, where theme colors
  // don't exist. The spinner appears only after hydration, so the server HTML and
  // the first client render match, and it never shows a default color.
  const hydrated = useHydrated();
  return (
    <View
      className="flex-1 items-center justify-center bg-background"
      role="progressbar"
      aria-label={es.loading}
    >
      {hydrated && typeof primary === 'string' ? (
        <ActivityIndicator size="large" color={primary} />
      ) : null}
    </View>
  );
}
