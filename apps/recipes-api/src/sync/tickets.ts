import { isRecord } from '../guard/parse';
import type { Database } from './database';
import { hashSecret, isToken, newToken } from './secrets';

/** Just long enough to open the connection. */
export const TICKET_TTL_MS = 30_000;

/** The entry in `sync_devices` a ticket was issued to, and the space it belongs to. */
export interface TicketOwner {
  readonly syncDevice: string;
  readonly spaceId: string;
}

/** Tickets a device may ask for each day (UTC). Each one costs up to three written rows. */
export const DAILY_TICKETS = 200;

/** One more row to read, by its key. */
const CREATED_AT =
  '(SELECT created_at FROM sync_spaces WHERE id = sync_devices.space_id) AS space_created_at';

export type IssuedTicket =
  /** `serverTime` (ms) lets the app notice that its own clock is wrong before it syncs. */
  | {
      readonly ticket: string;
      readonly serverTime: number;
      /** Whether the code that the device keeps still leads to its space. Only if it sent one. */
      readonly codeIsCurrent?: boolean;
      /** When the space was created (ms), so that the app leaves out what is older and not needed. */
      readonly spaceCreatedAt?: number;
    }
  | { readonly error: 'invalid_token' | 'daily_limit' };

/**
 * Issues a ticket for the token's device. It replaces the device's previous one, so tickets don't
 * pile up. If two tabs connect at the same moment, the one whose ticket was replaced is refused and
 * asks for another.
 *
 * With a `code`, it also says whether that is a code of the device's own space. One of another space
 * gets the same answer as one that doesn't exist, so a token is no way to try codes.
 */
export async function issueTicket(
  db: Database,
  token: string,
  code?: string,
  now = Date.now(),
): Promise<IssuedTicket> {
  const ticket = newToken();
  const tokenHash = await hashSecret(token);
  const day = new Date(now).toISOString().slice(0, 10);
  // The two statements see the same data, so an empty first reply can only mean the limit.
  const [issued, device] = await db.batch([
    db
      .prepare(
        `INSERT INTO sync_tickets (sync_device, ticket_hash, expires_at, day, issued)
         SELECT id, ?, ?, ?, 1 FROM sync_devices WHERE token_hash = ?
         ON CONFLICT (sync_device) DO UPDATE
           SET ticket_hash = excluded.ticket_hash, expires_at = excluded.expires_at,
             day = excluded.day, issued = CASE WHEN day = excluded.day THEN issued + 1 ELSE 1 END
           WHERE day <> excluded.day OR issued < ?
         RETURNING sync_device`,
      )
      .bind(await hashSecret(ticket), now + TICKET_TTL_MS, day, tokenHash, DAILY_TICKETS),
    code === undefined
      ? db
          .prepare(`SELECT id, ${CREATED_AT} FROM sync_devices WHERE token_hash = ?`)
          .bind(tokenHash)
      : db
          .prepare(
            `SELECT id, ${CREATED_AT}, EXISTS (
               SELECT 1 FROM sync_codes WHERE code_hash = ? AND space_id = sync_devices.space_id
             ) AS is_current
             FROM sync_devices WHERE token_hash = ?`,
          )
          .bind(await hashSecret(code), tokenHash),
  ]);
  if (issued?.results.length) {
    const [row] = device?.results ?? [];
    const { is_current: isCurrent, space_created_at: spaceCreatedAt } = isRecord(row) ? row : {};
    return {
      ticket,
      serverTime: now,
      ...(isCurrent !== undefined && { codeIsCurrent: isCurrent === 1 }),
      ...(typeof spaceCreatedAt === 'number' && { spaceCreatedAt }),
    };
  }
  return { error: device?.results.length ? 'daily_limit' : 'invalid_token' };
}

/**
 * Uses up a ticket and says whose it was; undefined if it is unknown, used or expired. Reading and
 * using it up are one statement, so two requests with the same ticket can't both get in. The entry
 * stays, with no valid ticket, to count the device's tickets of the day.
 */
export async function redeemTicket(
  db: Database,
  ticket: string | undefined,
  now = Date.now(),
): Promise<TicketOwner | undefined> {
  if (!isToken(ticket)) return undefined;
  const { results } = await db
    .prepare(
      `UPDATE sync_tickets SET expires_at = 0 WHERE ticket_hash = ? AND expires_at > ?
       RETURNING sync_device,
         (SELECT space_id FROM sync_devices WHERE id = sync_tickets.sync_device) AS space_id`,
    )
    .bind(await hashSecret(ticket), now)
    .all();
  const [row] = results;
  return isRecord(row) && typeof row.sync_device === 'string' && typeof row.space_id === 'string'
    ? { syncDevice: row.sync_device, spaceId: row.space_id }
    : undefined;
}
