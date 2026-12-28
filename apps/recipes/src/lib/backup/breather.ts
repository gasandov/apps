/** Longest work without a pause, so that the screen still answers. */
const MAX_BUSY_MS = 30;

/**
 * Returns a function to await between pieces of long work. It lets the app draw
 * and answer whenever the last pause was too long ago.
 */
export function createBreather(): () => Promise<void> {
  let lastPause = Date.now();
  return async () => {
    if (Date.now() - lastPause > MAX_BUSY_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastPause = Date.now();
    }
  };
}
