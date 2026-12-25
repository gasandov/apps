import { newId } from '@/lib/uuid';

/**
 * Changes that a closing tab had no time to save in IndexedDB, which can't be
 * waited for. They go to localStorage, which writes at once, and any tab that
 * saves next merges them in and then deletes them.
 *
 * Every copy gets a new key and is never rewritten, so whoever has merged a copy
 * can delete it without losing something newer.
 */
const KEY_PREFIX = 'recipes-unsaved:';

export type UnsavedCopy = Readonly<{ key: string; text: string }>;

export function isUnsavedCopy(key: string | null): key is string {
  return key?.startsWith(KEY_PREFIX) === true;
}

/** The copies of every tab. Throws if the browser doesn't let us read them. */
export function listUnsavedCopies(): UnsavedCopy[] {
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
  return keys.flatMap((key) => {
    const text = isUnsavedCopy(key) ? localStorage.getItem(key) : null;
    return key === null || text === null ? [] : [{ key, text }];
  });
}

/** Adds a copy and returns its key. Throws if it doesn't fit. */
export function addUnsavedCopy(text: string): string {
  const key = `${KEY_PREFIX}${newId()}`;
  localStorage.setItem(key, text);
  return key;
}
