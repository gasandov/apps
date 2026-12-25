import {
  createCustomPersister,
  Persists,
  type PersistedContent,
} from 'tinybase/persisters/with-schemas';

import { isRecord } from '@apps/shared';

import { type AppSchemas, type AppStore, createAppStore } from './create-store';
import { type Changes, toStampedTables } from './mergeable-stamps';

/**
 * The store's full content as text: every value with its time stamp, deletions
 * included.
 *
 * Merging goes through a TinyBase persister made for that one call. The store's own `applyMergeableChanges` is meant for data from other devices:
 * it skips changes stamped in the future, so a wrong clock would lose recipes.
 */

/** What TinyBase writes for a deleted value, as JSON has no `undefined`. */
const DELETED = '\uFFFC';

export type Content = PersistedContent<AppSchemas, Persists.MergeableStoreOnly, true>;

/** Changes when any value or time stamp in the store does. Quick, whatever the store's size. */
export function contentHash(store: AppStore): string {
  return store.getMergeableContentHashes().join(':');
}

function restoreDeleted(value: unknown): unknown {
  if (value === DELETED) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map(restoreDeleted);
  }
  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([id, child]) => [id, restoreDeleted(child)]))
    : value;
}

/** Only the outline: TinyBase checks every value in it when merging. */
function isContent(value: unknown): value is Content {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every((part: unknown) => Array.isArray(part) && isRecord(part[0]))
  );
}

/** The hash of a content and of each table and row in it, to find out later what changed. */
export type ContentHashes = Readonly<{
  all: string;
  tables: ReadonlyMap<string, Readonly<{ hash: number; rows: ReadonlyMap<string, number> }>>;
}>;

export function hashesOf([[tables, , tablesHash], [, , valuesHash]]: Content): ContentHashes {
  return {
    all: `${tablesHash}:${valuesHash}`,
    tables: new Map(
      Object.entries(tables).map(([tableId, [rows, , hash]]) => [
        tableId,
        { hash, rows: new Map(Object.entries(rows).map(([rowId, row]) => [rowId, row[2]])) },
      ]),
    ),
  };
}

function parseContent(text: string): Content {
  const content = restoreDeleted(JSON.parse(text));
  if (!isContent(content)) {
    throw new Error('The saved recipes are not in a known format.');
  }
  return content;
}

/** JSON text of the content, or of a part of it. */
function toText(content: unknown): string {
  return JSON.stringify(content, (_id, value: unknown) => (value === undefined ? DELETED : value));
}

/** The store's content now, with its hashes. */
export function exportContent(store: AppStore): Readonly<{ text: string; hashes: ContentHashes }> {
  const content = store.getMergeableContent();
  return { text: toText(content), hashes: hashesOf(content) };
}

/**
 * The rows that aren't the same as in what was saved, and all settings. For
 * `mergeContent` it is not `whole`. It must take almost no time, whatever the
 * store's size: a browser soon ends a page that is closing.
 */
export function exportUnsaved(store: AppStore, saved: ContentHashes | undefined): string {
  const tableIds = Object.keys(store.getMergeableTableHashes());
  // Only has the tables whose hash is another one now.
  const changedTables = store.getMergeableRowHashes(
    Object.fromEntries(tableIds.map((id) => [id, saved?.tables.get(id)?.hash ?? 0])),
  );
  const changedRows = Object.entries(changedTables).map(([tableId, rows]) => {
    const savedRows = saved?.tables.get(tableId)?.rows;
    const rowIds = Object.keys(rows).filter((rowId) => rows[rowId] !== savedRows?.get(rowId));
    return [tableId, Object.fromEntries(rowIds.map((rowId) => [rowId, {}]))] as const;
  });
  // Compared with rows that have no cells, it returns every cell in them.
  const tables = store.getMergeableCellDiff(Object.fromEntries(changedRows));
  return toText([tables, store.getMergeableValueDiff({})]);
}

/** Marks tables and values as something to merge. */
function toMerge(tables: unknown, values: unknown): Content {
  // TinyBase replaces the whole store with content in its plain form. The final
  // 1 makes it merge instead; its types leave that form out, hence the cast.
  return [tables, values, 1] as unknown as Content;
}

/** Rejects, changing nothing, if TinyBase can't take the content. */
async function loadContent(store: AppStore, content: Content): Promise<void> {
  const errors: unknown[] = [];
  const persister = createCustomPersister(
    store,
    async () => content,
    async () => undefined,
    () => undefined,
    () => undefined,
    (error) => errors.push(error),
    Persists.MergeableStoreOnly,
  );
  await persister.load();
  await persister.destroy();
  if (errors.length > 0) {
    throw errors[0];
  }
}

/** Merges changes into the store, those stamped in the future included. */
export async function mergeChanges(store: AppStore, changes: Changes): Promise<void> {
  const tables = toStampedTables(changes);
  if (Object.keys(tables).length > 0) {
    await loadContent(store, toMerge([tables], [{}]));
  }
}

/**
 * Merges saved content into the store: for each value, the newest one stays.
 * Returns what was saved. Rejects, changing nothing, if the text can't be read.
 * `whole` is false for what `exportUnsaved` returns.
 */
export async function mergeContent(store: AppStore, text: string, whole = true): Promise<Content> {
  const content = parseContent(text);
  // Replacing is twice as fast, but only safe with whole content in a store nobody has changed.
  const canReplace = whole && contentHash(store) === contentHash(createAppStore());
  await loadContent(store, canReplace ? content : toMerge(...content));
  return content;
}

/** Whether `saved` holds each value of `old`, or a newer one. Both are `[thing, time, hash]`. */
function stampCovers(saved: unknown, old: unknown): boolean {
  if (!Array.isArray(saved) || !Array.isArray(old)) {
    return false;
  }
  const [savedThing, savedTime = '']: unknown[] = saved;
  const [oldThing, oldTime = '']: unknown[] = old;
  if (isRecord(oldThing)) {
    return (
      isRecord(savedThing) &&
      Object.entries(oldThing).every(([id, child]) => stampCovers(savedThing[id], child))
    );
  }
  // Values filled in from the schema have no time, and anything may replace them.
  return (
    oldTime === '' ||
    String(savedTime) > String(oldTime) ||
    (savedTime === oldTime && savedThing === oldThing)
  );
}

/** Whether nothing in `oldText` would be lost by keeping only `savedText`. */
export function contentCovers(savedText: string, oldText: string): boolean {
  const saved = parseContent(savedText);
  return parseContent(oldText).every((part, index) => stampCovers(saved[index], part));
}
