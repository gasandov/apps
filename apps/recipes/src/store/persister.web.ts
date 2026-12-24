import { createDatabase } from '@/lib/indexed-db.web';
import { StorageRefusedError } from '@/lib/storage-refused-error';
import { withTimeLimit } from '@/lib/time-limit';
import { newId } from '@/lib/uuid';

import type { AppStore } from './create-store';
import { contentCovers, contentHash, exportContent, mergeContent } from './mergeable-content';
import { type OtherTabs, watchOtherTabs } from './other-tabs.web';
import type { StorageBackend } from './storage-backend';

const DB_NAME = 'recipes-store';
const OBJECT_STORE = 'store';
/** The store's content (see `mergeable-content.ts`). */
const CONTENT_KEY = 'content';
/** A new id for each write, so a tab can tell whether it has seen the saved content. */
const VERSION_KEY = 'version';

/** Where recipes were saved before IndexedDB (docs/decisions/0025). */
const OLD_STORAGE_KEY = 'recipes';

/** How long the browser may take before a save counts as failed. */
export const SAVE_LIMIT_MS = 10_000;
/** Longer than for a save: giving up on loading leaves the app in memory only. */
export const LOAD_LIMIT_MS = 15_000;

type Saved = Readonly<{ version: string; content: string }>;

/** The old entry, if there is one and the browser lets us read it. */
function readOldEntry(): string | undefined {
  try {
    return localStorage.getItem(OLD_STORAGE_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Web: saves the store in IndexedDB, together with other open tabs.
 *
 * Every write replaces the whole content, but only if the saved version is the
 * one this tab has already merged; both happen in one transaction. If not,
 * another tab saved first, so that content is merged in and the write starts
 * again. This is what keeps a stale tab, or a write we gave up on that ends
 * late, from overwriting anything newer.
 */
export function createStorageBackend(store: AppStore): StorageBackend {
  const database = createDatabase(DB_NAME, OBJECT_STORE);
  let otherTabs: OtherTabs | undefined;
  /** The store holds all of this saved version, whose content has `seenHash`. */
  let seenVersion: string | undefined;
  let seenHash: string | undefined;
  /** The old localStorage entry, until it is safely in IndexedDB. */
  let oldEntry: string | undefined;

  function readSavedVersion(signal: AbortSignal): Promise<unknown> {
    return database.run<unknown>(
      'readonly',
      (records) => {
        const version = records.get(VERSION_KEY);
        return () => version.result;
      },
      signal,
    );
  }

  /** What is saved, or undefined if nothing is. Rejects if it isn't what this app writes. */
  async function readSaved(signal: AbortSignal): Promise<Saved | undefined> {
    const [version, content] = await database.run<unknown[]>(
      'readonly',
      (records) => {
        const requests = [records.get(VERSION_KEY), records.get(CONTENT_KEY)];
        return () => requests.map((request) => request.result);
      },
      signal,
    );
    if (version === undefined && content === undefined) {
      return undefined;
    }
    if (typeof version !== 'string' || typeof content !== 'string') {
      throw new Error('The saved recipes are incomplete.');
    }
    return { version, content };
  }

  async function mergeSaved(signal: AbortSignal): Promise<void> {
    const saved = await readSaved(signal);
    signal.throwIfAborted();
    seenHash = saved && (await mergeContent(store, saved.content));
    seenVersion = saved?.version;
  }

  /** Writes the store. False, writing nothing, if there is a saved version not merged yet. */
  async function write(signal: AbortSignal): Promise<boolean> {
    const expected = seenVersion;
    const { text, hash } = await exportContent(store);
    const version = newId();
    const written = await database.run(
      'readwrite',
      (records) => {
        let matches = false;
        const saved = records.get(VERSION_KEY);
        saved.onsuccess = () => {
          matches = saved.result === expected;
          if (matches) {
            records.put(text, CONTENT_KEY);
            records.put(version, VERSION_KEY);
          }
          // Don't wait for the requests above, in case the page is closing.
          records.transaction.commit?.();
        };
        return () => matches;
      },
      signal,
    );
    signal.throwIfAborted();
    if (written) {
      seenVersion = version;
      seenHash = hash;
      otherTabs?.announce();
    }
    return written;
  }

  /**
   * Makes the store and the saved content the same: merges in what this tab
   * hasn't seen, and writes only if the store has something more.
   */
  async function synchronize(signal: AbortSignal): Promise<void> {
    for (;;) {
      const done =
        seenHash === contentHash(store)
          ? (await readSavedVersion(signal)) === seenVersion
          : await write(signal);
      signal.throwIfAborted();
      if (done) {
        return;
      }
      await mergeSaved(signal);
    }
  }

  /** Deletes the old entry once the saved content, read back, holds all of it. */
  async function finishMigration(signal: AbortSignal): Promise<void> {
    if (oldEntry === undefined) {
      return;
    }
    const saved = await readSaved(signal);
    signal.throwIfAborted();
    if (saved === undefined || !contentCovers(saved.content, oldEntry)) {
      throw new Error('The recipes moved to IndexedDB do not match the old ones.');
    }
    // A tab still running the old version may have changed it. Then it stays,
    // and the next launch merges it.
    if (readOldEntry() === oldEntry) {
      localStorage.removeItem(OLD_STORAGE_KEY);
    }
    oldEntry = undefined;
  }

  return {
    load: () =>
      withTimeLimit(LOAD_LIMIT_MS, async (signal) => {
        // Before IndexedDB: another tab may be moving it there right now.
        const old = readOldEntry();
        let refused: unknown;
        try {
          await mergeSaved(signal);
        } catch (error) {
          if (!(error instanceof StorageRefusedError)) {
            throw error;
          }
          refused = error; // The old recipes can still be shown.
        }
        if (old !== undefined) {
          await mergeContent(store, old);
          oldEntry = old;
        }
        if (refused !== undefined) {
          throw refused;
        }
      }),
    save: () =>
      withTimeLimit(SAVE_LIMIT_MS, async (signal) => {
        await synchronize(signal);
        await finishMigration(signal);
      }),
    watch(onChange) {
      const tabs = watchOtherTabs(DB_NAME, onChange);
      otherTabs = tabs;
      return () => {
        otherTabs = undefined;
        tabs.close();
      };
    },
    close: database.close,
  };
}
