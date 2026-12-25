import { createDatabase } from '@/lib/indexed-db.web';
import { StorageRefusedError } from '@/lib/storage-refused-error';
import { withTimeLimit } from '@/lib/time-limit';
import { newId } from '@/lib/uuid';

import type { AppStore } from './create-store';
import type { MergeKeepingDeletions } from './keep-deletions';
import {
  type ContentHashes,
  contentCovers,
  contentHash,
  exportContent,
  exportUnsaved,
  hashesOf,
  mergeContent,
} from './mergeable-content';
import { type OtherTabs, watchOtherTabs } from './other-tabs.web';
import type { StorageBackend } from './storage-backend';
import { addUnsavedCopy, listUnsavedCopies, type UnsavedCopy } from './unsaved-copies.web';

const DB_NAME = 'recipes-store';
const OBJECT_STORE = 'store';
/** The store's content (see `mergeable-content.ts`). */
const CONTENT_KEY = 'content';
/** A new id for each write, so a tab can tell whether it has seen the saved content. */
const VERSION_KEY = 'version';

/** How long the browser may take before a save counts as failed. */
export const SAVE_LIMIT_MS = 10_000;
/** Longer than for a save: giving up on loading leaves the app in memory only. */
export const LOAD_LIMIT_MS = 15_000;

type Saved = Readonly<{ version: string; content: string }>;

/**
 * Lets the page do what is waiting, such as drawing a change or closing. Not a
 * timer: browsers slow those down in hidden tabs.
 */
function letPageGoFirst(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(undefined);
  });
}

/**
 * Runs `action` once more, on a new connection, if it fails: browsers sometimes
 * drop the old one.
 */
async function withOneRetry(
  signal: AbortSignal,
  action: () => Promise<void>,
  canRetry: (error: unknown) => boolean = () => true,
): Promise<void> {
  try {
    await action();
  } catch (error) {
    signal.throwIfAborted();
    if (!canRetry(error)) {
      throw error;
    }
    console.warn('Device storage error; trying again', error);
    await action();
  }
}

/**
 * What closed tabs left in localStorage; nothing if the browser doesn't let us
 * read it. Those few last changes are no reason to stop saving everything else:
 * they stay where they are, and any later save that can read them merges them in.
 */
function readUnsavedCopies(): UnsavedCopy[] {
  try {
    return listUnsavedCopies();
  } catch (error) {
    console.error('Unsaved changes of closed tabs could not be read', error);
    return [];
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
export function createStorageBackend(
  store: AppStore,
  merge: MergeKeepingDeletions,
): StorageBackend {
  const database = createDatabase(DB_NAME, OBJECT_STORE);
  let otherTabs: OtherTabs | undefined;
  /** The store holds all of this saved version, whose content has these hashes. */
  let seenVersion: string | undefined;
  let seenHashes: ContentHashes | undefined;
  /** Copies merged into the store, until they are safely in IndexedDB. */
  let mergedCopies: UnsavedCopy[] = [];
  /** Copies that can't be read. They stay where they are. */
  const unreadableCopies = new Set<string>();
  /** This tab's own unsaved copy, and the hash the store had then. */
  let ownCopy: Readonly<{ key: string; hash: string }> | undefined;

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
    seenHashes = saved && hashesOf(await merge(() => mergeContent(store, saved.content)));
    seenVersion = saved?.version;
  }

  /** Writes the store. False, writing nothing, if there is a saved version not merged yet. */
  async function write(signal: AbortSignal): Promise<boolean> {
    const expected = seenVersion;
    const { text, hashes } = exportContent(store);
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
      seenHashes = hashes;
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
        seenHashes?.all === contentHash(store)
          ? (await readSavedVersion(signal)) === seenVersion
          : await write(signal);
      signal.throwIfAborted();
      if (done) {
        return;
      }
      await mergeSaved(signal);
    }
  }

  /** Merges in the changes that closed tabs had no time to save. */
  async function takeUnsavedCopies(copies: readonly UnsavedCopy[]): Promise<void> {
    for (const copy of copies) {
      const isKnown =
        copy.key === ownCopy?.key ||
        unreadableCopies.has(copy.key) ||
        mergedCopies.some(({ key }) => key === copy.key);
      if (!isKnown) {
        try {
          await merge(() => mergeContent(store, copy.text, false));
          mergedCopies = [...mergedCopies, copy];
        } catch (error) {
          // A few last changes are no reason to stop saving everything else.
          console.error('Unsaved changes of a closed tab could not be read', error);
          unreadableCopies.add(copy.key);
        }
      }
    }
  }

  /** Deletes the merged copies once the saved content, read back, holds it all. */
  async function deleteMergedCopies(signal: AbortSignal): Promise<void> {
    if (mergedCopies.length === 0) {
      return;
    }
    const saved = await readSaved(signal);
    signal.throwIfAborted();
    for (const { key, text } of mergedCopies) {
      if (saved === undefined || !contentCovers(saved.content, text)) {
        throw new Error('The saved recipes do not include the unsaved changes of a closed tab.');
      }
      localStorage.removeItem(key);
    }
    mergedCopies = [];
  }

  async function save(signal: AbortSignal): Promise<void> {
    // Preparing a big store takes a while, and a closing page has little time:
    // `keepUnsavedCopy` must not have to wait for it.
    await letPageGoFirst();
    signal.throwIfAborted();
    const ownCopyBefore = ownCopy;
    await takeUnsavedCopies(readUnsavedCopies());
    await synchronize(signal);
    await deleteMergedCopies(signal);
    // Only the copy made before this save: a later one may hold newer changes.
    if (ownCopyBefore !== undefined && ownCopy === ownCopyBefore) {
      localStorage.removeItem(ownCopyBefore.key);
      ownCopy = undefined;
    }
  }

  /** Keeps what isn't saved yet in localStorage, as this page may be closing. */
  function keepUnsavedCopy() {
    const hash = contentHash(store);
    if (hash === seenHashes?.all || hash === ownCopy?.hash) {
      return;
    }
    try {
      const text = exportUnsaved(store, seenHashes);
      const previousCopy = ownCopy;
      ownCopy = { key: addUnsavedCopy(text), hash };
      if (previousCopy !== undefined) {
        localStorage.removeItem(previousCopy.key);
      }
      // Without this, copies would pile up for as long as saving keeps failing.
      const covered = mergedCopies.filter((copy) => contentCovers(text, copy.text));
      covered.forEach((copy) => localStorage.removeItem(copy.key));
      mergedCopies = mergedCopies.filter((copy) => !covered.includes(copy));
    } catch (error) {
      // Full or blocked: the save already on its way is all there is.
      console.error('Unsaved changes could not be kept', error);
    }
  }

  return {
    load: () =>
      withTimeLimit(LOAD_LIMIT_MS, async (signal) => {
        // Before IndexedDB: another tab may be moving them there right now.
        const copies = readUnsavedCopies();
        await withOneRetry(
          signal,
          () => mergeSaved(signal),
          (error) => !(error instanceof StorageRefusedError),
        );
        await takeUnsavedCopies(copies);
      }),
    save: () => withTimeLimit(SAVE_LIMIT_MS, (signal) => withOneRetry(signal, () => save(signal))),
    hasUnsavedChanges: () => mergedCopies.length > 0 || seenHashes?.all !== contentHash(store),
    watch(onChange) {
      const tabs = watchOtherTabs(DB_NAME, { onChange, onLeave: keepUnsavedCopy });
      otherTabs = tabs;
      return () => {
        otherTabs = undefined;
        tabs.close();
      };
    },
    close: database.close,
  };
}
