/** A clock further from the server's than this doesn't connect: the room refuses 5 minutes ahead. */
export const MAX_CLOCK_ERROR_MS = 4 * 60_000;

/**
 * The server's clock (ms), from what it said and the time passed since the
 * answer came. The answer took a moment to arrive, so this is always a little
 * behind and never ahead. `monotonicNow` counts the time since some moment (ms),
 * and doesn't jump when someone sets the clock. In a sleeping device it may stop,
 * which only leaves this further behind.
 */
export function createServerClock(serverTime: number, monotonicNow: () => number): () => number {
  const receivedAt = monotonicNow();
  return () => serverTime + Math.max(0, monotonicNow() - receivedAt);
}

/**
 * Whether this device's clock is wrong. The server looked at its own at some
 * moment between `askedAt` and `answeredAt`, both by this device's clock, so a
 * slow answer doesn't count as an error.
 */
export function isClockWrong(serverTime: number, askedAt: number, answeredAt: number): boolean {
  return askedAt - serverTime > MAX_CLOCK_ERROR_MS || serverTime - answeredAt > MAX_CLOCK_ERROR_MS;
}
