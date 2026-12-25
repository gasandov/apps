import type { AppStore } from './create-store';
import type { MergeKeepingDeletions } from './keep-deletions';

/**
 * Where the store is kept: `persister.ts` on phones, `persister.web.ts` on web.
 * `createDeviceStorage` never calls `load` or `save` while another is running.
 */
export type StorageBackend = Readonly<{
  /**
   * Reads what was saved into the store; does nothing on a first launch.
   * Rejects if saved data can't be read, with a `StorageRefusedError` if the
   * browser doesn't store anything.
   */
  load: () => Promise<void>;
  /** Saves all of the store. Rejects unless everything is really saved. */
  save: () => Promise<void>;
  /** Whether the store holds anything that isn't saved. Without it, assume so after a failure. */
  hasUnsavedChanges?: () => boolean;
  /**
   * Calls `onChange` when something else, such as another tab, may have changed
   * the saved data. The next `save` then merges it in. Returns a way to stop.
   */
  watch?: (onChange: () => void) => () => void;
  close: () => void;
}>;

/** Whatever the backend reads into the store must go through `merge`. */
export type CreateStorageBackend = (
  store: AppStore,
  merge: MergeKeepingDeletions,
) => StorageBackend;
