import { StorageRefusedError } from '@/lib/storage-refused-error';

import type { AppStore } from './create-store';
import { createDeletionKeeper, type MergeKeepingDeletions } from './keep-deletions';
import { contentHash } from './mergeable-content';
import { createSaveQueue } from './save-queue';
import type { CreateStorageBackend } from './storage-backend';

/**
 * - `ok`: changes are being saved.
 * - `saveFailed`: the last save failed, so the newest changes are only in memory.
 * - `memoryOnly`: saved data couldn't be read, so nothing is saved until the app restarts.
 * - `refused`: the browser doesn't store anything, so nothing is saved either.
 */
export type StorageStatus = 'ok' | 'saveFailed' | 'memoryOnly' | 'refused';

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
  /** Every change from elsewhere, such as the sync server, goes into the store through this. */
  merge: MergeKeepingDeletions;
  close: () => void;
}>;

/**
 * Loads and saves the store, one call at a time, and reports whether that works.
 *
 * If saved data exists but can't be read, nothing is ever written, so the
 * unreadable data is not overwritten.
 *
 * `removePhoto` gets the photos of recipes deleted elsewhere, such as in another
 * tab, once that is saved.
 */
export function createDeviceStorage(
  store: AppStore,
  createBackend: CreateStorageBackend,
  onStatusChange: (status: StorageStatus) => void,
  removePhoto: (uri: string) => void,
): DeviceStorage {
  const deletions = createDeletionKeeper(store);
  const backend = createBackend(store, deletions.merge);
  let stopSaving: (() => void) | undefined;
  let closed = false;
  let afterSave: (() => void)[] = [];

  function report(status: StorageStatus) {
    if (!closed) {
      onStatusChange(status);
    }
  }

  async function write(): Promise<boolean> {
    if (closed) {
      return false;
    }
    await backend.save();
    return !closed; // Closing drops a write that hadn't started.
  }

  /** Writes, then runs the actions whose changes were made before the write started. */
  async function writeAndFollowUp(): Promise<boolean> {
    const covered = afterSave;
    afterSave = [];
    let saved = false;
    try {
      saved = await write();
    } finally {
      if (!saved) {
        afterSave = [...covered, ...afterSave];
      }
    }
    if (saved) {
      covered.forEach((action) => action());
      deletions.takeUnusedPhotos().forEach(removePhoto);
    }
    return saved;
  }

  const queueSave = createSaveQueue(writeAndFollowUp, (saved) => {
    // A save also reads what other tabs saved. If only that failed, nothing can be lost.
    const nothingToLose = saved || backend.hasUnsavedChanges?.() === false;
    report(nothingToLose ? 'ok' : 'saveFailed');
  });

  /** Saves after every change, whether made here or somewhere else. */
  function startSaving(): () => void {
    let lastHash = contentHash(store);
    // Compares hashes, as TinyBase's own list of changes leaves out values that
    // look the same but have a newer time stamp, and those must be saved too.
    const listenerId = store.addDidFinishTransactionListener(() => {
      const hash = contentHash(store);
      if (hash !== lastHash) {
        lastHash = hash;
        void queueSave();
      }
    });
    const stopWatching = backend.watch?.(() => void queueSave());
    return () => {
      store.delListener(listenerId);
      stopWatching?.();
    };
  }

  return {
    async start(prepare) {
      let refused = false;
      try {
        await backend.load().catch((error: unknown) => {
          if (!(error instanceof StorageRefusedError)) {
            throw error;
          }
          refused = true; // Nothing to protect: the app starts as on a first launch.
        });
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
      if (refused) {
        report('refused');
        return;
      }
      stopSaving = startSaving();
      await queueSave();
    },
    // Without it, saving never started: there is unreadable data to protect, or nowhere to save.
    save: () => (stopSaving === undefined ? Promise.resolve(false) : queueSave()),
    whenSaved(action) {
      if (stopSaving !== undefined) {
        afterSave.push(action);
        void queueSave();
      }
    },
    merge: deletions.merge,
    close() {
      closed = true;
      stopSaving?.();
      backend.close();
    },
  };
}
