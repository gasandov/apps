import { isRecord } from '../guard/parse';
import type { Database } from '../sync/database';
import { hashSecret, isToken, newToken } from '../sync/secrets';
import { STATE_MS, type SignInRequest } from './sign-in';

/**
 * How long the app may take to use a grant, with a question to the person in between. Never less than
 * `STATE_MS`: while Google's answer could be sent again, its row must be there to refuse it.
 */
export const GRANT_MS = STATE_MS;

/**
 * A grant for the account, or undefined if this sign-in already gave one: its challenge is only good
 * for one. Expired grants go at the same time, so there are never more than those of the last minutes.
 */
export async function createGrant(
  db: Database,
  sub: string,
  { challenge }: Pick<SignInRequest, 'challenge'>,
  now = Date.now(),
): Promise<string | undefined> {
  const grant = newToken();
  const [, created] = await db.batch([
    db.prepare('DELETE FROM google_grants WHERE expires_at <= ?').bind(now),
    db
      .prepare(
        `INSERT INTO google_grants (grant_hash, google_sub, challenge, expires_at)
         VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING challenge`,
      )
      .bind(await hashSecret(grant), sub, challenge, now + GRANT_MS),
  ]);
  return created?.results.length ? grant : undefined;
}

/**
 * Uses up a grant and says whose account it is. Undefined if it is unknown, expired or spent, or if
 * `verifier` isn't the secret of the device that started. A wrong one doesn't spend it.
 */
export async function spendGrant(
  db: Database,
  { grant, verifier }: Readonly<{ grant: string; verifier: string }>,
  now = Date.now(),
): Promise<string | undefined> {
  if (!isToken(grant) || !isToken(verifier)) return undefined;
  const good = 'grant_hash = ? AND challenge = ? AND expires_at > ? AND google_sub IS NOT NULL';
  const values = [await hashSecret(grant), await hashSecret(verifier), now];
  // One transaction, so two requests with the same grant can't both read it.
  const [found] = await db.batch([
    db.prepare(`SELECT google_sub FROM google_grants WHERE ${good}`).bind(...values),
    db.prepare(`UPDATE google_grants SET google_sub = NULL WHERE ${good}`).bind(...values),
  ]);
  const [row] = found?.results ?? [];
  return isRecord(row) && typeof row.google_sub === 'string' ? row.google_sub : undefined;
}
