import { useState } from 'react';

import { removeAt } from '@/lib/list-edit';

/**
 * Stable React keys for a list of form rows, and which rows are closed.
 * Removing a row doesn't hand its focus, scroll or open state to the row after
 * it. `initiallyClosed` has one entry per starting row; added rows start open.
 */
export function useFormRows(initiallyClosed: readonly boolean[]) {
  // `next` is the key of the next new row: a key is never used again.
  const [{ keys }, setRows] = useState(() => ({
    keys: initiallyClosed.map((_, index) => index),
    next: initiallyClosed.length,
  }));
  const [closed, setClosed] = useState<ReadonlySet<number>>(
    () => new Set(initiallyClosed.flatMap((isClosed, index) => (isClosed ? [index] : []))),
  );

  return {
    keys,
    isOpen: (index: number) => {
      const key = keys[index];
      return key === undefined || !closed.has(key);
    },
    toggle: (index: number) => {
      const key = keys[index];
      if (key === undefined) return;
      setClosed((current) => {
        const changed = new Set(current);
        if (!changed.delete(key)) changed.add(key);
        return changed;
      });
    },
    /** Opens rows, e.g. the ones with errors. */
    open: (indexes: readonly number[]) => {
      const opened = new Set(indexes.map((index) => keys[index]));
      setClosed((current) => new Set([...current].filter((key) => !opened.has(key))));
    },
    add: () => setRows(({ keys, next }) => ({ keys: [...keys, next], next: next + 1 })),
    remove: (index: number) =>
      setRows(({ keys, next }) => ({ keys: removeAt(keys, index, next), next: next + 1 })),
  };
}
