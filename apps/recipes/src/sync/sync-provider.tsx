import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
  useSyncExternalStore,
} from 'react';

import { useAppStore, useDeviceStorage } from '@/store/store-provider';

import type { SyncAccess } from './access';
import type { SyncState } from './connection';
import type { LostRecipe } from './lost-recipes';
import { createSyncSwitch, type SyncSwitch } from './sync-switch';

const SyncContext = createContext<SyncSwitch | null>(null);

type SyncProviderProps = Readonly<
  PropsWithChildren<
    /** Without access, sync is off. */
    | { access?: undefined; onRecipesLost?: undefined }
    | {
        /** Another object is another connection, so keep the same one while the space is the same. */
        access: SyncAccess | undefined;
        /** Gets the recipes with changes made here that another device deleted, once each. */
        onRecipesLost: (recipes: readonly LostRecipe[]) => void;
      }
  >
>;

/** Keeps the app connected to its space while there is `access`. Use inside StoreProvider. */
export function SyncProvider({ children, access, onRecipesLost }: SyncProviderProps) {
  const store = useAppStore();
  const storage = useDeviceStorage();
  const [sync] = useState(() => createSyncSwitch());
  const tellLost = useEffectEvent((recipes: readonly LostRecipe[]) => onRecipesLost?.(recipes));

  useEffect(
    () =>
      access === undefined
        ? undefined
        : sync.turnOn({ store, storage, access, onRecipesLost: (recipes) => tellLost(recipes) }),
    [sync, store, storage, access],
  );

  return <SyncContext value={sync}>{children}</SyncContext>;
}

/** How sync is going, and a way to try now (see `SyncConnection`). Use inside SyncProvider. */
export function useSync(): Readonly<{ state: SyncState; retry: () => void }> {
  const sync = useContext(SyncContext);
  if (sync === null) {
    throw new Error('useSync must be used inside SyncProvider');
  }
  const state = useSyncExternalStore(sync.watch, sync.getState, sync.getState);
  return { state, retry: sync.retry };
}
