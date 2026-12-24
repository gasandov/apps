import { FakeIndexedDb, installGlobals } from '@/test-utils/fake-indexed-db';

import { createAppStore } from '../create-store';
import { createDeviceStorage, type StorageStatus } from '../device-storage';
import { createStorageBackend } from '../persister.web';
import { listRecipeIds } from '../recipes';
import type { CreateStorageBackend } from '../storage-backend';

export const DB_NAME = 'recipes-store';
export const OLD_KEY = 'recipes';

/** The channel tabs talk over. Set `asleep` for tabs that miss messages. */
class FakeChannel {
  static open: FakeChannel[] = [];
  static asleep = false;
  private listener: () => void = () => undefined;

  constructor() {
    FakeChannel.open.push(this);
  }
  addEventListener(_type: string, listener: () => void) {
    this.listener = listener;
  }
  postMessage() {
    if (!FakeChannel.asleep) {
      FakeChannel.open.filter((other) => other !== this).forEach((other) => other.listener());
    }
  }
  close() {
    FakeChannel.open = FakeChannel.open.filter((other) => other !== this);
  }
}

/** A browser with empty storage, whose parts a test can break. */
export function createFakeBrowser() {
  const indexedDb = new FakeIndexedDb();
  const oldStorage = new Map<string, string>();
  const shownListeners = new Set<() => void>();
  FakeChannel.open = [];
  FakeChannel.asleep = false;
  const restore = installGlobals({
    indexedDB: indexedDb,
    BroadcastChannel: FakeChannel,
    localStorage: {
      length: 0,
      getItem: (key: string) => oldStorage.get(key) ?? null,
      setItem: (key: string, value: string) => oldStorage.set(key, value),
      removeItem: (key: string) => oldStorage.delete(key),
    },
    document: {
      visibilityState: 'visible',
      addEventListener: (_type: string, listener: () => void) => shownListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => shownListeners.delete(listener),
    },
  });
  return {
    indexedDb,
    oldStorage,
    restore,
    setAsleep: (asleep: boolean) => (FakeChannel.asleep = asleep),
    /** The user goes back to a tab. */
    showTabs: () => shownListeners.forEach((listener) => listener()),
  };
}

/** One tab, not started yet. */
export function openTab(createBackend: CreateStorageBackend = createStorageBackend) {
  const store = createAppStore();
  const statuses: StorageStatus[] = [];
  const storage = createDeviceStorage(store, createBackend, (status) => statuses.push(status));
  return { store, storage, statuses, prepare: jest.fn() };
}

/** Opens a tab and waits until it is ready to use. */
export async function startTab() {
  const tab = openTab();
  await tab.storage.start(tab.prepare);
  return tab;
}

/** Opens the app again, as after a reload, and lists its recipes. */
export async function savedRecipeIds(): Promise<string[]> {
  const { store, storage } = await startTab();
  storage.close();
  return listRecipeIds(store);
}
