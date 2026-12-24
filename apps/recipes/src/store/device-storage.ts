import type { AppStore } from './create-store';
import { createSaveQueue } from './save-queue';

/**
 * - `ok`: changes are being saved.
 * - `saveFailed`: the last save failed, so the newest changes are only in memory.
 * - `memoryOnly`: saved data couldn't be read, so nothing is saved until the app restarts.
 */
export type StorageStatus = 'ok' | 'saveFailed' | 'memoryOnly';

/** The part of a TinyBase persister used here. Its own auto-save must stay off. */
type StorePersister = Readonly<{
  load: () => Promise<unknown>;
  save: () => Promise<unknown>;
  getStats: () => Readonly<{ saves?: number }>;
  destroy: () => Promise<unknown>;
}>;

/** Where the store is kept: `persister.ts` on phones, `persister.web.ts` on web. */
export type StorageBackend = Readonly<{
  /** Whether anything was saved before, so a failed load is not mistaken for a first launch. */
  hasSavedData: () => boolean | Promise<boolean>;
  createAppPersister: (store: AppStore, onError: (error: unknown) => void) => StorePersister;
}>;

export type DeviceStorage = Readonly<{
  /**
   * Loads saved data, runs `prepare` (first-launch content), then saves now and
   * after every change. Never rejects: problems show up in the status.
   */
  start: (prepare: () => void | Promise<void>) => Promise<void>;
  /** Saves every change made so far. True only if it was really written. */
  save: () => Promise<boolean>;
  /**
   * Runs `action` once every change made so far is really written, however many
   * saves that takes. Kept in memory only: closing the app first drops it.
   */
  whenSaved: (action: () => void) => void;
  close: () => void;
}>;

/**
 * Loads and saves the store, and reports whether that works.
 *
 * TinyBase resolves `load` and `save` even when they fail, and only passes the
 * error to a callback that doesn't say which call it belongs to. So this module
 * makes every call itself, one at a time, instead of using TinyBase's auto-save.
 *
 * If saved data exists but can't be read, nothing is ever written, so the
 * unreadable data is not overwritten.
 */
export function createDeviceStorage(
  store: AppStore,
  { hasSavedData, createAppPersister }: StorageBackend,
  onStatusChange: (status: StorageStatus) => void,
): DeviceStorage {
  let errors: unknown[] = [];
  let persister: StorePersister | undefined;
  let listenerId: string | undefined;
  let closed = false;
  let afterSave: (() => void)[] = [];

  function report(status: StorageStatus) {
    if (!closed) {
      onStatusChange(status);
    }
  }

  async function load(): Promise<void> {
    const hadSavedData = await hasSavedData();
    if (closed) {
      return;
    }
    persister = createAppPersister(store, (error) => errors.push(error));
    await persister.load();
    // On a first launch there is nothing to read, and TinyBase reports that as
    // an error, which is expected.
    if (hadSavedData && errors.length > 0) {
      throw errors[0];
    }
  }

  async function write(): Promise<boolean> {
    if (closed || persister === undefined) {
      return false;
    }
    errors = [];
    const { saves } = persister.getStats();
    await persister.save();
    if (closed) {
      return false; // Closing drops a write that hadn't started.
    }
    errors.forEach((error) => console.error('Device storage error', error));
    // TinyBase skips a save, without an error, while it is loading.
    return errors.length === 0 && persister.getStats().saves !== saves;
  }

  /** Writes, then runs the actions whose changes were made before the write started. */
  async function writeAndFollowUp(): Promise<boolean> {
    const covered = afterSave;
    afterSave = [];
    const saved = await write();
    if (saved) {
      covered.forEach((action) => action());
    } else {
      afterSave = [...covered, ...afterSave];
    }
    return saved;
  }

  const queueSave = createSaveQueue(writeAndFollowUp, (saved) =>
    report(saved ? 'ok' : 'saveFailed'),
  );

  return {
    async start(prepare) {
      try {
        await load();
        if (closed) {
          return;
        }
        await prepare();
      } catch (error) {
        if (!closed) {
          console.error('Saved data could not be read; changes will not be saved', error);
        }
        report('memoryOnly');
        return;
      }
      if (closed) {
        return;
      }
      listenerId = store.addDidFinishTransactionListener(() => {
        // The mergeable changes also cover deletions of rows this device never had.
        const [[tables], [values]] = store.getTransactionMergeableChanges();
        if (Object.keys(tables).length > 0 || Object.keys(values).length > 0) {
          void queueSave();
        }
      });
      await queueSave();
    },
    // Without the listener, saving never started: there is unreadable data to protect.
    save: () => (listenerId === undefined ? Promise.resolve(false) : queueSave()),
    whenSaved(action) {
      if (listenerId !== undefined) {
        afterSave.push(action);
        void queueSave();
      }
    },
    close() {
      closed = true;
      if (listenerId !== undefined) {
        store.delListener(listenerId);
      }
      void persister?.destroy();
    },
  };
}
