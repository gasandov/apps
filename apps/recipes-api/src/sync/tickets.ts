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

/** Issues a ticket for the token's device, or undefined for an unknown token. Clears expired ones. */
export async function issueTicket(
  db: Database,
  token: string,
  now = Date.now(),
): Promise<string | undefined> {
  const ticket = newToken();
  const [, issued] = await db.batch([
    db.prepare('DELETE FROM sync_tickets WHERE expires_at <= ?').bind(now),
    db
      .prepare(
        `INSERT INTO sync_tickets (ticket_hash, sync_device, expires_at)
         SELECT ?, id, ? FROM sync_devices WHERE token_hash = ?
         RETURNING sync_device`,
      )
      .bind(await hashSecret(ticket), now + TICKET_TTL_MS, await hashSecret(token)),
  ]);
  return issued?.results.length ? ticket : undefined;
}

/**
 * Uses up a ticket and says whose it was; undefined if it is unknown, used or expired. Reading and
 * deleting are one statement, so two requests with the same ticket can't both get in.
 */
export async function redeemTicket(
  db: Database,
  ticket: string | undefined,
  now = Date.now(),
): Promise<TicketOwner | undefined> {
  if (!isToken(ticket)) return undefined;
  const { results } = await db
    .prepare(
      `DELETE FROM sync_tickets WHERE ticket_hash = ? AND expires_at > ?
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
