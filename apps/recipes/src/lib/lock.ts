/**
 * Lets something be done once at a time. It is outside React because a second press can come
 * before the next render, and state would still say that nothing is being done.
 */
export function createLock() {
  const watchers = new Set<() => void>();
  let holder: object | undefined;

  function setHolder(next: object | undefined) {
    holder = next;
    watchers.forEach((watcher) => watcher());
  }

  return {
    isTaken: () => holder !== undefined,
    /**
     * Undefined if it is taken: then there is nothing to do. If not, how to give it back, which
     * says whether it was still held: false means that nobody waits for the result any more.
     */
    take(): (() => boolean) | undefined {
      if (holder !== undefined) return undefined;
      const mine = {};
      setHolder(mine);
      return () => {
        if (holder !== mine) return false;
        setHolder(undefined);
        return true;
      };
    },
    /** Whoever has it. */
    free: () => setHolder(undefined),
    watch(watcher: () => void) {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },
  };
}
