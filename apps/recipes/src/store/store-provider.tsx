import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';

import { removePhoto } from '@/lib/photo-storage';

import { createAppStore, type AppStore } from './create-store';
import { createDeviceStorage, type DeviceStorage, type StorageStatus } from './device-storage';
import { TinyBaseProvider } from './hooks';
import { createStorageBackend } from './persister';
import { addSampleRecipes } from './sample-recipes';

const StoreContext = createContext<AppStore | null>(null);
const DeviceStorageContext = createContext<DeviceStorage | null>(null);
const StorageStatusContext = createContext<StorageStatus>('ok');

/**
 * Creates the store, loads saved data from the device, then keeps saving
 * every change. Children render only once loading has finished, so no
 * screen ever shows an empty store by mistake; until then `fallback` shows.
 * `onReady` is called once loading has finished.
 *
 * If saving or loading fails, the app keeps working in memory and
 * `useStorageStatus` says so.
 */
export function StoreProvider({
  children,
  fallback = null,
  onReady,
}: Readonly<PropsWithChildren<{ fallback?: ReactNode; onReady?: () => void }>>) {
  const [store] = useState(createAppStore);
  const [status, setStatus] = useState<StorageStatus>('ok');
  // Set once loading has finished.
  const [storage, setStorage] = useState<DeviceStorage>();
  const ready = storage !== undefined;

  useEffect(() => {
    let active = true;
    const opening = createDeviceStorage(store, createStorageBackend, setStatus, removePhoto);

    async function prepare() {
      addSampleRecipes(store);
      // Mock recipes for local testing (`start:mock`). The import must stay
      // inside `if (__DEV__)`: that is what keeps them out of production builds.
      if (__DEV__) {
        const { mockSizeFromText, setMockRecipes } = await import('@/dev/seed-mock-recipes');
        if (active) {
          setMockRecipes(store, mockSizeFromText(process.env.EXPO_PUBLIC_MOCK_RECIPES));
        }
      }
    }

    void opening.start(prepare).then(() => {
      if (active) {
        setStorage(opening);
      }
    });

    return () => {
      active = false;
      opening.close();
    };
  }, [store]);

  useEffect(() => {
    if (ready) {
      onReady?.();
    }
  }, [ready, onReady]);

  if (storage === undefined) {
    return fallback;
  }
  return (
    <StoreContext value={store}>
      <DeviceStorageContext value={storage}>
        <StorageStatusContext value={status}>
          <TinyBaseProvider store={store}>{children}</TinyBaseProvider>
        </StorageStatusContext>
      </DeviceStorageContext>
    </StoreContext>
  );
}

/** The app's store. Use inside StoreProvider. */
export function useAppStore(): AppStore {
  const store = useContext(StoreContext);
  if (store === null) {
    throw new Error('useAppStore must be used inside StoreProvider');
  }
  return store;
}

/**
 * Saving on this device. Changes save on their own; use this only when something
 * depends on the result. `merge` is only for what comes from elsewhere (see `DeviceStorage`).
 */
export function useDeviceStorage(): Pick<DeviceStorage, 'save' | 'whenSaved' | 'merge'> {
  const storage = useContext(DeviceStorageContext);
  if (storage === null) {
    throw new Error('useDeviceStorage must be used inside StoreProvider');
  }
  return storage;
}

/** Whether changes are being saved on this device. */
export function useStorageStatus(): StorageStatus {
  return useContext(StorageStatusContext);
}
