import { StorageRefusedError } from './storage-refused-error';

/** Starts requests on the object store. The function it returns reads the result once all is done. */
type Action<T> = (store: IDBObjectStore) => () => T;

export type Database = Readonly<{
  /**
   * Runs `action` in one transaction. Resolves only once that is complete, so a
   * write that fails late (a full disk) rejects. Aborting the signal cancels it.
   */
  run: <T>(mode: IDBTransactionMode, action: Action<T>, signal: AbortSignal) => Promise<T>;
  /** Closes the connection once running transactions end. A later `run` opens a new one. */
  close: () => void;
}>;

function hasName(error: unknown, name: string): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === name;
}

/** Chrome reports blocked storage as an unknown error in IndexedDB, but localStorage makes it clear. */
function isLocalStorageBlocked(): boolean {
  try {
    return typeof localStorage.length !== 'number';
  } catch {
    return true;
  }
}

/** Tells a browser that refuses to store anything from a database that can't be opened. */
function openError(error: unknown): unknown {
  const refused =
    hasName(error, 'SecurityError') ||
    hasName(error, 'InvalidStateError') || // Firefox, in some private windows.
    isLocalStorageBlocked();
  return refused ? new StorageRefusedError(error) : error;
}

/**
 * An IndexedDB database with one object store. It connects on first use, and
 * again after anything goes wrong: a connection that got stuck or was closed by
 * the browser is never used twice.
 */
export function createDatabase(name: string, storeName: string): Database {
  let connection: Promise<IDBDatabase> | undefined;

  /** Stops using a connection, and closes it even if it only opens later. */
  function drop(dropped: Promise<IDBDatabase>) {
    if (connection === dropped) {
      connection = undefined;
    }
    dropped.then(
      (db) => db.close(),
      () => undefined,
    );
  }

  function connect(): Promise<IDBDatabase> {
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        throw new DOMException('This browser has no IndexedDB.', 'SecurityError');
      }
      // If another tab blocks this, the request waits for it to let go. Tabs do
      // so on `versionchange` below, and the caller's time limit covers the rest.
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName);
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => drop(opening);
        // Another tab wants to upgrade or delete the database.
        db.onversionchange = () => drop(opening);
        resolve(db);
      };
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      throw openError(error);
    });
    return opening;
  }

  async function begin(
    mode: IDBTransactionMode,
    signal: AbortSignal,
    canRetry = true,
  ): Promise<IDBTransaction> {
    connection ??= connect();
    const current = connection;
    // Also when opening is what got stuck, so the next call opens a new one.
    signal.addEventListener('abort', () => drop(current), { once: true });
    try {
      const db = await current;
      signal.throwIfAborted();
      // `strict`: complete means really on disk, as something may be deleted next.
      return db.transaction(storeName, mode, { durability: 'strict' });
    } catch (error) {
      drop(current);
      // The connection was closed in the meantime. Nothing ran yet, so try a new one.
      if (canRetry && !signal.aborted && hasName(error, 'InvalidStateError')) {
        return begin(mode, signal, false);
      }
      throw error;
    }
  }

  return {
    async run(mode, action, signal) {
      const transaction = await begin(mode, signal);
      return new Promise((resolve, reject) => {
        const abort = () => {
          try {
            transaction.abort();
          } catch {
            // It had already ended.
          }
        };
        const fail = (error: unknown) => {
          signal.removeEventListener('abort', abort);
          // The connection may be the problem.
          if (connection !== undefined) {
            drop(connection);
          }
          reject(error);
        };
        signal.addEventListener('abort', abort, { once: true });
        transaction.onabort = () =>
          fail(transaction.error ?? new Error('The database transaction was cancelled.'));
        try {
          const getResult = action(transaction.objectStore(storeName));
          transaction.oncomplete = () => {
            signal.removeEventListener('abort', abort);
            resolve(getResult());
          };
        } catch (error) {
          abort();
          fail(error);
        }
      });
    },
    close() {
      if (connection !== undefined) {
        drop(connection);
      }
    },
  };
}
