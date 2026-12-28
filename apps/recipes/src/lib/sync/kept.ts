import { isRecord } from '@apps/shared';

import type { KeyValueStorage } from '../chef/device-id';

/** Each call says the `id` of the membership that it is about (see `MembershipState`). */
export type Kept<Value> = Readonly<{
  /** The same object until something changes. Empty if what is kept is of another membership. */
  getState: (id: string) => Value;
  /** Calls back after each change, also one made in another tab. Returns a way to stop. */
  watch: (onChange: () => void) => () => void;
  /**
   * Replaces what is kept of another membership. Changes nothing if it gets the same object back,
   * and leaves nothing written if it gets the empty one.
   */
  update: (id: string, change: (now: Value) => Value) => void;
}>;

type KeptOptions<Value> = Readonly<{
  key: string;
  storage: KeyValueStorage;
  /** As `MembershipStorage.watch`. */
  watch: (key: string, onChange: () => void) => () => void;
  /** Takes any JSON, as a newer version of the app may have written it. */
  parse: (saved: unknown) => Value;
  empty: Value;
}>;

/**
 * Something small that this device remembers of its place in a space after closing the app, and
 * never syncs. It is kept with the membership's id, so nobody has to clear it on leaving: a tab that
 * was asleep can't know whether what it finds is of the old place or already of the new one.
 * Nothing is read until someone asks. If it can't be written, it lasts as long as the app is open.
 */
export function createKept<Value>({
  key,
  storage,
  watch,
  parse,
  empty,
}: KeptOptions<Value>): Kept<Value> {
  type Owned = Readonly<{ id: string; value: Value }>;
  const watchers = new Set<() => void>();
  let stopWatching: (() => void) | undefined;
  /** What the device has. Undefined until it is read. */
  let knownText: string | undefined;
  let owned: Owned | undefined;

  function setOwned(next: Owned | undefined) {
    owned = next;
    [...watchers].forEach((watcher) => watcher());
  }

  function parseText(text: string): Owned | undefined {
    try {
      const saved: unknown = JSON.parse(text);
      return isRecord(saved) && typeof saved.id === 'string'
        ? { id: saved.id, value: parse(saved.value) }
        : undefined;
    } catch {
      return undefined;
    }
  }

  /** What is only here, because it couldn't be written, stays until the text there is another one. */
  function refresh() {
    let text: string;
    try {
      text = storage.getItem(key) ?? '';
    } catch {
      return;
    }
    const isNew = text !== (knownText ?? '');
    knownText = text;
    if (isNew) {
      setOwned(text === '' ? undefined : parseText(text));
    }
  }

  const valueOf = (id: string) => (owned?.id === id ? owned.value : empty);

  return {
    getState(id) {
      if (knownText === undefined) {
        refresh();
        knownText ??= '';
      }
      return valueOf(id);
    },
    watch(onChange) {
      watchers.add(onChange);
      if (stopWatching === undefined) {
        stopWatching = watch(key, refresh);
        refresh(); // Nobody was listening until now.
      }
      return () => {
        watchers.delete(onChange);
        if (watchers.size === 0) {
          stopWatching?.();
          stopWatching = undefined;
        }
      };
    },
    update(id, change) {
      refresh(); // Another tab may have changed it.
      const before = valueOf(id);
      const value = change(before);
      if (value === before) {
        return;
      }
      const next = value === empty ? undefined : { id, value };
      const text = next === undefined ? '' : JSON.stringify(next);
      if (text !== (knownText ?? '')) {
        try {
          storage.setItem(key, text);
          knownText = text;
        } catch {
          // It is still remembered until the app closes.
        }
      }
      setOwned(next);
    },
  };
}
