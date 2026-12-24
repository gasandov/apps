import {
  createContext,
  useContext,
  useEffect,
  useState,
  type PropsWithChildren,
  type ReactNode,
} from 'react';

import { createAppStore, type AppStore } from './create-store';
import { TinyBaseProvider } from './hooks';
import { createAppPersister, hasSavedData } from './persister';
import { addSampleRecipes } from './sample-recipes';

const StoreContext = createContext<AppStore | null>(null);

/**
 * Creates the store, loads saved data from the device, then keeps saving
 * every change. Children render only once loading has finished, so no
 * screen ever shows an empty store by mistake; until then `fallback` shows.
 * `onReady` is called once loading has finished.
 *
 * If saved data exists but can't be read, the app runs in memory and never
 * saves, so the unreadable data is not overwritten.
 */
export function StoreProvider({
  children,
  fallback = null,
  onReady,
}: Readonly<PropsWithChildren<{ fallback?: ReactNode; onReady?: () => void }>>) {
  const [store] = useState(createAppStore);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let loading = true;
    let loadFailed = false;
    // On a first launch there is nothing to read, and the load reports that
    // as an error, which is expected.
    const hadSavedData = hasSavedData();
    const persister = createAppPersister(store, (error) => {
      if (loading) {
        loadFailed = true;
      }
      if (hadSavedData || !loading) {
        console.error('Device storage error', error);
      }
    });

    async function start() {
      await persister.load();
      loading = false;
      if (!active) {
        return;
      }
      if (loadFailed && hadSavedData) {
        console.error('Saved data could not be read; changes will not be saved');
        return;
      }
      addSampleRecipes(store);
      // Mock recipes for local testing (`start:mock`). The import must stay
      // inside `if (__DEV__)`: that is what keeps them out of production builds.
      if (__DEV__) {
        const { mockSizeFromText, setMockRecipes } = await import('@/dev/seed-mock-recipes');
        if (!active) {
          return;
        }
        setMockRecipes(store, mockSizeFromText(process.env.EXPO_PUBLIC_MOCK_RECIPES));
      }
      await persister.startAutoSave();
    }

    start()
      .catch((error: unknown) => {
        console.error('Could not start device storage', error);
      })
      .finally(() => {
        if (active) {
          setReady(true);
        }
      });

    return () => {
      active = false;
      void persister.destroy();
    };
  }, [store]);

  useEffect(() => {
    if (ready) {
      onReady?.();
    }
  }, [ready, onReady]);

  if (!ready) {
    return fallback;
  }
  return (
    <StoreContext value={store}>
      <TinyBaseProvider store={store}>{children}</TinyBaseProvider>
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
