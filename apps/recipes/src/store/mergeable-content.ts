import {
  createCustomPersister,
  Persists,
  type PersistedContent,
} from 'tinybase/persisters/with-schemas';

import { isRecord } from '@apps/shared';

import { type AppSchemas, type AppStore, createAppStore } from './create-store';

/**
 * The store's full content as text: every value with its time stamp, deletions
 * included. It is what TinyBase's localStorage persister wrote before, so the
 * old entry reads the same way.
 *
 * Merging goes through a TinyBase persister made for that one call. The store's own `applyMergeableChanges` is meant for data from other devices:
 * it skips changes stamped in the future, so a wrong clock would lose recipes.
 */

/** What TinyBase writes for a deleted value, as JSON has no `undefined`. */
const DELETED = '\uFFFC';

type Content = PersistedContent<AppSchemas, Persists.MergeableStoreOnly, true>;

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
    value.every((part: unknown) => Array.isArray(part) && part.length === 3 && isRecord(part[0]))
  );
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

/** The store's content now, with its hash. */
export function exportContent(store: AppStore): Readonly<{ text: string; hash: string }> {
  return { text: toText(store.getMergeableContent()), hash: contentHash(store) };
}

/** The part of a stamp, `[thing, time, hash]`, that isn't the same in `saved`; undefined if none. */
function changedPart(now: unknown, saved: unknown): unknown {
  const [thing, time, hash]: unknown[] = Array.isArray(now) ? now : [];
  const [savedThing, savedTime, savedHash]: unknown[] = Array.isArray(saved) ? saved : [];
  if (time === savedTime && hash === savedHash) {
    return undefined;
  }
  if (!isRecord(thing)) {
    return now;
  }
  const savedChildren = isRecord(savedThing) ? savedThing : {};
  const children = Object.entries(thing)
    .map(([id, child]) => [id, changedPart(child, savedChildren[id])] as const)
    .filter(([, child]) => child !== undefined);
  return [Object.fromEntries(children), time, hash];
}

/**
 * What the store has and `savedText` doesn't: usually very little, even in a
 * big store. For `mergeContent` it is not `whole`.
 */
export function exportUnsaved(store: AppStore, savedText: string | undefined): string {
  const saved: unknown = savedText === undefined ? [] : JSON.parse(savedText);
  const savedParts: unknown[] = Array.isArray(saved) ? saved : [];
  return toText(
    store
      .getMergeableContent()
      .map((part, index) => changedPart(part, savedParts[index]) ?? [{}, '', 0]),
  );
}

/**
 * Merges saved content into the store: for each value, the newest one stays.
 * Returns the saved content's hash. Rejects, changing nothing, if the text
 * can't be read. `whole` is false for what `exportUnsaved` returns.
 */
export async function mergeContent(store: AppStore, text: string, whole = true): Promise<string> {
  const content = parseContent(text);
  const [tables, values] = content;
  // TinyBase replaces the whole store with content in its plain form, which is
  // twice as fast but only safe with whole content in a store nobody has
  // changed. The final 1 makes it merge instead; its types leave that form out,
  // hence the cast.
  const canReplace = whole && contentHash(store) === contentHash(createAppStore());
  const toLoad = canReplace ? content : ([tables, values, 1] as unknown as Content);
  const errors: unknown[] = [];
  const persister = createCustomPersister(
    store,
    async () => toLoad,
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
  return `${tables[2]}:${values[2]}`;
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
