import { useFocusEffect } from 'expo-router';
import { useCallback, useState, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { appGoogleEntry } from '@/lib/sync/app-google-entry';
import { appSyncClient } from '@/lib/sync/app-membership';
import type { GoogleEntryState } from '@/lib/sync/google-entry';

/** Browsers don't have what the sign-in needs in a page that isn't secure. */
const canUseGoogle = () => Platform.OS === 'web' && globalThis.crypto?.subtle !== undefined;

/**
 * Whether people can get in with Google, asked once for each visit to the screen, and how it goes.
 * While nobody knows, and without a network, it isn't offered.
 */
export function useGoogle(): Readonly<{ isOffered: boolean; entry: GoogleEntryState }> {
  const [isOffered, setIsOffered] = useState(false);
  const entry = useSyncExternalStore(
    appGoogleEntry.watch,
    appGoogleEntry.getState,
    appGoogleEntry.getState,
  );
  useFocusEffect(
    useCallback(() => {
      if (!canUseGoogle()) {
        return undefined;
      }
      appGoogleEntry.noteReturn();
      const controller = new AbortController();
      void appSyncClient.hasGoogle(controller.signal).then((isOn) => {
        if (!controller.signal.aborted) setIsOffered(isOn);
      });
      return () => controller.abort();
    }, []),
  );
  return { isOffered, entry };
}
