import { createDatabase } from '@/lib/indexed-db.web';
import { StorageRefusedError } from '@/lib/storage-refused-error';
import { withTimeLimit } from '@/lib/time-limit';
import { newId } from '@/lib/uuid';

import type { AppStore } from './create-store';
import {
  type ContentHashes,
  contentCovers,
  contentHash,
  exportContent,
  exportUnsaved,
  mergeContent,
} from './mergeable-content';
import { type OtherTabs, watchOtherTabs } from './other-tabs.web';
import type { StorageBackend } from './storage-backend';
import {
  addUnsavedCopy,
  isUnsavedCopy,
  listUnsavedCopies,
  type LocalCopy,
} from './unsaved-copies.web';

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

/** The old entry, if there is one. Throws if the browser doesn't let us read it. */
function readOldEntry(): LocalCopy | undefined {
  const text = localStorage.getItem(OLD_STORAGE_KEY);
  return text === null ? undefined : { key: OLD_STORAGE_KEY, text };
}

/** Everything in localStorage that belongs in IndexedDB, or why it can't be read. */
function readLocalCopies() {
  try {
    return { oldEntry: readOldEntry(), unsaved: listUnsavedCopies() };
  } catch (error) {
    return { error };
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
  /** The store holds all of this saved version, whose content has these hashes. */
  let seenVersion: string | undefined;
  let seenHashes: ContentHashes | undefined;
  /** What was merged from localStorage, until it is safely in IndexedDB. */
  let moving: LocalCopy[] = [];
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
    seenHashes = saved && (await mergeContent(store, saved.content));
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
  async function takeUnsavedCopies(copies: readonly LocalCopy[]): Promise<void> {
    for (const copy of copies) {
      const isKnown =
        copy.key === ownCopy?.key ||
        unreadableCopies.has(copy.key) ||
        moving.some(({ key }) => key === copy.key);
      if (!isKnown) {
        try {
          await mergeContent(store, copy.text, false);
          moving = [...moving, copy];
        } catch (error) {
          // A few last changes are no reason to stop saving everything else.
          console.error('Unsaved changes of a closed tab could not be read', error);
          unreadableCopies.add(copy.key);
        }
      }
    }
  }

  /** Deletes what was merged from localStorage once the saved content, read back, holds it all. */
  async function finishMoving(signal: AbortSignal): Promise<void> {
    if (moving.length === 0) {
      return;
    }
    const saved = await readSaved(signal);
    signal.throwIfAborted();
    for (const { key, text } of moving) {
      if (saved === undefined || !contentCovers(saved.content, text)) {
        throw new Error('The recipes moved to IndexedDB do not match the ones in localStorage.');
      }
      // A tab still running the old version may have changed the old entry. Then
      // it stays, and the next launch merges it.
      if (localStorage.getItem(key) === text) {
        localStorage.removeItem(key);
      }
    }
    moving = [];
  }

  async function save(signal: AbortSignal): Promise<void> {
    // Preparing a big store takes a while, and a closing page has little time:
    // `keepUnsavedCopy` must not have to wait for it.
    await letPageGoFirst();
    signal.throwIfAborted();
    const ownCopyBefore = ownCopy;
    await takeUnsavedCopies(readLocalCopies().unsaved ?? []);
    await synchronize(signal);
    await finishMoving(signal);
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
      const covered = moving.filter(
        (copy) => isUnsavedCopy(copy.key) && contentCovers(text, copy.text),
      );
      covered.forEach((copy) => localStorage.removeItem(copy.key));
      moving = moving.filter((copy) => !covered.includes(copy));
    } catch (error) {
      // Full or blocked: the save already on its way is all there is.
      console.error('Unsaved changes could not be kept', error);
    }
  }

  return {
    load: () =>
      withTimeLimit(LOAD_LIMIT_MS, async (signal) => {
        // Before IndexedDB: another tab may be moving them there right now.
        const local = readLocalCopies();
        const { oldEntry } = local;
        try {
          await withOneRetry(
            signal,
            () => mergeSaved(signal),
            (error) => !(error instanceof StorageRefusedError),
          );
        } catch (error) {
          if (error instanceof StorageRefusedError && oldEntry !== undefined) {
            await mergeContent(store, oldEntry.text); // The old recipes can still be shown.
          }
          throw error;
        }
        if (local.unsaved === undefined) {
          throw local.error; // There may be recipes in there.
        }
        if (oldEntry !== undefined) {
          await mergeContent(store, oldEntry.text);
          moving = [oldEntry];
        }
        await takeUnsavedCopies(local.unsaved);
      }),
    save: () => withTimeLimit(SAVE_LIMIT_MS, (signal) => withOneRetry(signal, () => save(signal))),
    hasUnsavedChanges: () => moving.length > 0 || seenHashes?.all !== contentHash(store),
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
