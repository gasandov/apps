import { useEffect, useEffectEvent } from 'react';
import { AppState } from 'react-native';

import { deviceStorage } from '@/lib/chef/device-storage';
import { deleteExpired, LOOK_EVERY_MS } from '@/store/delete-expired';
import type { ClockReading } from '@/store/deletion-clock';
import { useDeletedRecipes } from '@/store/hooks';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';
import { useSync } from '@/sync/sync-provider';
import type { AppSyncState } from '@/sync/sync-switch';

import { forgetRecipeChat } from './use-recipe-chat';
import { useMembership } from './use-membership';

/** Whether an exchange has just ended with nothing left to do, so what others did is all here. */
const isUpToDate = (state: AppSyncState) =>
  state.status === 'synced' &&
  !state.isWorking &&
  !state.hasProblem &&
  state.recipesLeft === 0 &&
  state.heldUntil === undefined;

/**
 * Deletes for good the recently deleted recipes whose 30 days are over. Use it once, in the
 * layout.
 *
 * In a space it only looks just after an exchange, by the server's clock: at any other
 * moment, someone may have recovered a recipe and this device not know yet.
 */
export function useExpiredRecipes(): void {
  const store = useAppStore();
  const storage = useDeviceStorage();
  const membership = useMembership();
  const { state } = useSync();
  const marks = JSON.stringify(useDeletedRecipes().map(({ id, deletedAt }) => [id, deletedAt]));
  const isAlone = membership.status === 'none';
  const isSynced = membership.status === 'member' && isUpToDate(state);

  function readClock(): ClockReading | undefined {
    if (isAlone) {
      return { now: Date.now(), isServer: false };
    }
    const now = membership.status === 'member' ? membership.access.serverNow?.() : undefined;
    return now === undefined ? undefined : { now, isServer: true };
  }

  const look = useEffectEvent((signal: AbortSignal) => {
    void deleteExpired({
      store,
      storage,
      memory: deviceStorage,
      readClock: () => (signal.aborted ? undefined : readClock()),
    }).then((ids) => ids.forEach(forgetRecipeChat));
  });

  useEffect(() => {
    if (!isSynced) {
      return undefined;
    }
    const over = new AbortController();
    look(over.signal);
    return () => over.abort();
  }, [isSynced]);

  useEffect(() => {
    if (!isAlone) {
      return undefined;
    }
    const over = new AbortController();
    look(over.signal);
    const timer = setInterval(() => look(over.signal), LOOK_EVERY_MS);
    // Timers stop while the app is in the background.
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') {
        look(over.signal);
      }
    });
    return () => {
      over.abort();
      clearInterval(timer);
      subscription.remove();
    };
  }, [isAlone, marks]);
}
