import { useEffect, useEffectEvent } from 'react';
import { AppState } from 'react-native';

import { deviceStorage } from '@/lib/chef/device-storage';
import { deleteExpired, deleteExpiredPhotos, LOOK_EVERY_MS } from '@/store/delete-expired';
import type { ClockReading } from '@/store/deletion-clock';
import { useDeletedRecipes } from '@/store/hooks';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';
import { useUpToDate } from '@/sync/sync-provider';

import { forgetRecipeChat } from './use-recipe-chat';
import { useMembership } from './use-membership';

/**
 * Deletes for good the recently deleted recipes whose 60 days are over and, in a space, the photos
 * replaced 37 days ago. Use it once, in the layout.
 *
 * In a space it only looks when the server has just said that this device has everything, once
 * for each connection, and by the server's clock: at any other moment, someone may have
 * recovered a recipe and this device not know yet.
 */
export function useExpiredRecipes(): void {
  const store = useAppStore();
  const storage = useDeviceStorage();
  const membership = useMembership();
  const marks = JSON.stringify(useDeletedRecipes().map(({ id, deletedAt }) => [id, deletedAt]));
  const isAlone = membership.status === 'none';

  async function look(readClock: () => ClockReading | undefined) {
    const options = { store, storage, memory: deviceStorage, readClock };
    (await deleteExpired(options)).forEach(forgetRecipeChat);
    if (!isAlone) {
      await deleteExpiredPhotos(options);
    }
  }

  useUpToDate((isStillUpToDate) => {
    if (membership.status === 'member') {
      const { id: space, access } = membership;
      void look(() => {
        const now = isStillUpToDate() ? access.serverNow?.() : undefined;
        return now === undefined ? undefined : { now, space };
      });
    }
  });

  const lookAlone = useEffectEvent(
    (signal: AbortSignal) => void look(() => (signal.aborted ? undefined : { now: Date.now() })),
  );
  useEffect(() => {
    if (!isAlone) {
      return undefined;
    }
    const over = new AbortController();
    const lookNow = () => lookAlone(over.signal);
    lookNow();
    const timer = setInterval(lookNow, LOOK_EVERY_MS);
    // Timers stop while the app is in the background.
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') {
        lookNow();
      }
    });
    return () => {
      over.abort();
      clearInterval(timer);
      subscription.remove();
    };
  }, [isAlone, marks]);
}
