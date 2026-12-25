import type { AppStore } from './create-store';
import type { CreateStorageBackend } from './storage-backend';

/** The part of a TinyBase persister used here. Its own auto-save must stay off. */
type StorePersister = Readonly<{
  load: () => Promise<unknown>;
  save: () => Promise<unknown>;
  getStats: () => Readonly<{ saves?: number }>;
  destroy: () => Promise<unknown>;
}>;

type PersisterSource = Readonly<{
  /** Whether anything was saved before, so a failed load is not mistaken for a first launch. */
  hasSavedData: () => boolean;
  createPersister: (store: AppStore, onError: (error: unknown) => void) => StorePersister;
}>;

/**
 * Saves with one of TinyBase's own persisters. TinyBase resolves `load` and
 * `save` even when they fail, and only passes the error to a callback that
 * doesn't say which call it belongs to; here they reject instead.
 */
export function createTinyBaseBackend({
  hasSavedData,
  createPersister,
}: PersisterSource): CreateStorageBackend {
  return (store, merge) => {
    let errors: unknown[] = [];
    let persister: StorePersister | undefined;
    /** Opened on first use, so a failure is handled like any unreadable data. */
    const open = () => (persister ??= createPersister(store, (error) => errors.push(error)));

    return {
      load: () =>
        merge(async () => {
          const hadSavedData = hasSavedData();
          await open().load();
          // On a first launch there is nothing to read, and TinyBase reports that
          // as an error, which is expected.
          if (hadSavedData && errors.length > 0) {
            throw errors[0];
          }
        }),
      async save() {
        errors = [];
        const current = open();
        const { saves } = current.getStats();
        await current.save();
        if (errors.length > 0) {
          throw errors[0];
        }
        if (current.getStats().saves === saves) {
          throw new Error('TinyBase skipped the save.'); // It does so while loading.
        }
      },
      close() {
        void persister?.destroy();
      },
    };
  };
}
