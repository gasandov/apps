import { createLock } from './lock';

/**
 * Lets a form be saved only once at a time, and not after it closes: a photo may take long, and
 * the form may be left meanwhile.
 */
export function createFormSaving() {
  const lock = createLock();
  let isClosed = false;

  function close() {
    isClosed = true;
  }

  return {
    isSaving: lock.isTaken,
    isClosed: () => isClosed,
    watch: lock.watch,
    /** Stays so after a save that worked, as the form is about to close. */
    start: () => void lock.take(),
    /** After a save that failed: it can be saved again. */
    stop: lock.free,
    /** While the form is on screen. Returns how to close it. */
    open() {
      isClosed = false;
      return close;
    },
    close,
  };
}
