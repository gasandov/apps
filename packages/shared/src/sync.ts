/**
 * How the app tells its sync room that a connection is alive. The room answers by itself, even while
 * it sleeps, so a ping costs nothing on Cloudflare. Both texts must be exactly these.
 */
export const SYNC_PING = {
  /** A TinyBase message: "what are your hashes?". If a room ever read it, it would just answer. */
  request: '\n["p",1,""]',
  /** The answer to a question TinyBase's client never asked, so it ignores it. */
  reply: 'S\n["p",0,[0,0]]',
  /** How often a connected app sends one. */
  everyMs: 30_000,
  /**
   * How long without a ping or a message until a connection counts as lost: three pings may fail or
   * come late. A lost one is only closed when its device needs the place for a new one.
   */
  lostAfterMs: 120_000,
} as const;
