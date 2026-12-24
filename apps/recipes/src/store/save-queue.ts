/**
 * Runs `write` one at a time and says how each one ended. `write` must save
 * everything at once, reading the data when it starts.
 *
 * Each call resolves with the result of a write that starts after the call, so
 * it covers every change made before it. Calls that come while a write is
 * running share the next one. As writes never overlap, `onResult` always gets
 * the newest result last: an old success can't hide a newer failure.
 */
export function createSaveQueue(
  write: () => Promise<boolean>,
  onResult: (saved: boolean) => void,
): () => Promise<boolean> {
  let last: Promise<boolean> = Promise.resolve(true);
  let waiting: Promise<boolean> | undefined;

  async function runAfter(previous: Promise<boolean>): Promise<boolean> {
    await previous;
    waiting = undefined; // The data is read from here on: later calls need another write.
    let saved = false;
    try {
      saved = await write();
    } catch (error) {
      console.error('Device storage error', error);
    }
    onResult(saved);
    return saved;
  }

  return () => {
    if (waiting === undefined) {
      waiting = runAfter(last);
      last = waiting;
    }
    return waiting;
  };
}
