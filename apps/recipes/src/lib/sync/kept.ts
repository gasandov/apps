import type { KeyValueStorage } from '../chef/device-id';

export type Kept<Value> = Readonly<{
  /** The same object until something changes. */
  getState: () => Value;
  /** Calls back after each change, also one made in another tab. Returns a way to stop. */
  watch: (onChange: () => void) => () => void;
  /** Changes nothing if it gets the same object back. */
  update: (change: (now: Value) => Value) => void;
  /** Writes nothing if nothing is kept. */
  clear: () => void;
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
 * Something small that this device remembers after closing the app, and never syncs. Nothing is read
 * until someone asks. If it can't be written, it lasts as long as the app is open.
 */
export function createKept<Value>({
  key,
  storage,
  watch,
  parse,
  empty,
}: KeptOptions<Value>): Kept<Value> {
  const watchers = new Set<() => void>();
  let stopWatching: (() => void) | undefined;
  /** What the device has. Undefined until it is read. */
  let knownText: string | undefined;
  let state = empty;

  function setState(next: Value) {
    if (next !== state) {
      state = next;
      [...watchers].forEach((watcher) => watcher());
    }
  }

  function parseText(text: string): Value {
    if (text === '') {
      return empty;
    }
    try {
      return parse(JSON.parse(text));
    } catch {
      return empty;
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
    if (text !== (knownText ?? '')) {
      knownText = text;
      setState(parseText(text));
    }
    knownText = text;
  }

  function update(change: (now: Value) => Value) {
    refresh(); // Another tab may have changed it.
    const next = change(state);
    if (next === state) {
      return;
    }
    const text = next === empty ? '' : JSON.stringify(next);
    if (text !== (knownText ?? '')) {
      try {
        storage.setItem(key, text);
        knownText = text;
      } catch {
        // It is still remembered until the app closes.
      }
    }
    setState(next);
  }

  return {
    getState() {
      if (knownText === undefined) {
        refresh();
        knownText ??= '';
      }
      return state;
    },
    watch(onChange) {
      watchers.add(onChange);
      stopWatching ??= watch(key, refresh);
      return () => {
        watchers.delete(onChange);
        if (watchers.size === 0) {
          stopWatching?.();
          stopWatching = undefined;
        }
      };
    },
    update,
    clear: () => update(() => empty),
  };
}
