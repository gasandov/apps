/**
 * Lets a form be saved only once at a time, and not after it closes. It is outside React because
 * a second press, or a photo that takes long, can come before the next render.
 */
export function createFormSaving() {
  const watchers = new Set<() => void>();
  let isSaving = false;
  let isClosed = false;

  function setSaving(next: boolean) {
    isSaving = next;
    watchers.forEach((watcher) => watcher());
  }

  function close() {
    isClosed = true;
  }

  return {
    isSaving: () => isSaving,
    isClosed: () => isClosed,
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
    /** Stays so after a save that worked, as the form is about to close. */
    start: () => setSaving(true),
    /** After a save that failed: it can be saved again. */
    stop: () => setSaving(false),
    /** While the form is on screen. Returns how to close it. */
    open() {
      isClosed = false;
      return close;
    },
    close,
  };
}
