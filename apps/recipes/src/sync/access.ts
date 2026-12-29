/** What the server says when asked for a ticket (`POST /sync/ticket`). */
export type TicketAnswer =
  /**
   * Good for one connection within 30 seconds. `serverTime` is the server's clock (ms), and
   * `spaceCreatedAt` when the space was created, by that same clock. An older server doesn't say it.
   */
  | Readonly<{ ticket: string; serverTime: number; spaceCreatedAt?: number }>
  /** `revoked`: this device is no longer in the space. `daily_limit`: no more tickets today (UTC). */
  | Readonly<{ error: 'revoked' | 'daily_limit' }>;

/** How a device gets into its space: with the sync code (S5) or with Google (S7). */
export type SyncAccess = Readonly<{
  /**
   * What this device calls the space: another one each time that it joins, also if it is the same
   * space, and the same one in all its tabs. Not a secret.
   */
  spaceId: string;
  /**
   * Asks for a ticket. Rejects if there is no answer, or one that isn't a
   * `TicketAnswer`: it is asked again later. The signal says that nobody waits
   * any more. The ticket must not be logged or saved, nor be in an error.
   */
  getTicket: (signal: AbortSignal) => Promise<TicketAnswer>;
  /** Whether this device has finished its first sync with this space. A new space starts at false. */
  firstSyncDone: () => boolean;
  /**
   * Notes it. It runs in the same instant as the first upload, so write it at
   * once, or start to without waiting, and say so in `firstSyncDone` from then
   * on. If it throws, nothing is uploaded and the first sync starts again.
   */
  markFirstSyncDone: () => void;
  /**
   * The server's clock (ms), from the last ticket. Undefined until there is one. Without it,
   * recipes are never deleted for good by themselves (`deletion-clock.ts`).
   */
  serverNow?: () => number | undefined;
}>;
