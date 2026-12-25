import { FakeIndexedDb, installGlobals } from '@/test-utils/fake-indexed-db';

import { createAppStore } from '../create-store';
import { createDeviceStorage, type StorageStatus } from '../device-storage';
import { createStorageBackend } from '../persister.web';
import { listRecipeIds } from '../recipes';
import type { CreateStorageBackend } from '../storage-backend';

export const DB_NAME = 'recipes-store';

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
  const localEntries = new Map<string, string>();
  const shownListeners = new Set<() => void>();
  FakeChannel.open = [];
  FakeChannel.asleep = false;
  const leaveListeners = new Set<() => void>();
  const storageListeners = new Set<(event: Partial<StorageEvent>) => void>();
  const windowListeners = (type: string) =>
    type === 'storage' ? storageListeners : leaveListeners;
  const page = { visibilityState: 'visible' };
  let isFull = false;
  let isBlocked = false;
  const check = (allowed: boolean, name: string) => {
    if (!allowed) {
      throw new DOMException('Test failure', name);
    }
  };
  const restore = installGlobals({
    indexedDB: indexedDb,
    BroadcastChannel: FakeChannel,
    localStorage: {
      get length() {
        return localEntries.size;
      },
      key: (index: number) => [...localEntries.keys()][index] ?? null,
      getItem: (key: string) => {
        check(!isBlocked, 'SecurityError');
        return localEntries.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        check(!isFull, 'QuotaExceededError');
        localEntries.set(key, value);
      },
      removeItem: (key: string) => localEntries.delete(key),
    },
    document: Object.assign(page, {
      addEventListener: (_type: string, listener: () => void) => shownListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => shownListeners.delete(listener),
    }),
    window: Object.assign(Object.create(globalThis), {
      addEventListener: (type: string, listener: () => void) => windowListeners(type).add(listener),
      removeEventListener: (type: string, listener: () => void) =>
        windowListeners(type).delete(listener),
    }),
  });
  return {
    indexedDb,
    localEntries,
    restore,
    setAsleep: (asleep: boolean) => (FakeChannel.asleep = asleep),
    /** Hides or shows every tab. */
    setVisible(visible: boolean) {
      page.visibilityState = visible ? 'visible' : 'hidden';
      shownListeners.forEach((listener) => listener());
    },
    /** `pagehide`: every tab is closing, or going to the back/forward cache. */
    leavePages: () => leaveListeners.forEach((listener) => listener()),
    /** Another tab writes to localStorage. */
    writeFromOtherTab(key: string, newValue: string) {
      localEntries.set(key, newValue);
      storageListeners.forEach((listener) => listener({ key, newValue }));
    },
    setLocalStorageFull: (full: boolean) => (isFull = full),
    setLocalStorageBlocked: (blocked: boolean) => (isBlocked = blocked),
  };
}

/** One tab, not started yet. */
export function openTab(createBackend: CreateStorageBackend = createStorageBackend) {
  const store = createAppStore();
  const statuses: StorageStatus[] = [];
  const removePhoto = jest.fn<void, [string]>();
  const storage = createDeviceStorage(
    store,
    createBackend,
    (status) => statuses.push(status),
    removePhoto,
  );
  return { store, storage, statuses, removePhoto, prepare: jest.fn() };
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
