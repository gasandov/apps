import type { Database } from '../sync/database';
import { hashSecret, newToken } from '../sync/secrets';
import { sql, type Sql } from '../sync/sql';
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

/** What the app shows to use a grant: `verifier` is the secret whose hash was the challenge. */
export type GrantProof = Readonly<{ grant: string; verifier: string }>;

const isGood = async ({ grant, verifier }: GrantProof, now: number): Promise<Sql> =>
  sql`grant_hash = ${await hashSecret(grant)} AND challenge = ${await hashSecret(verifier)}
      AND expires_at > ${now} AND google_sub IS NOT NULL`;

/**
 * Whose account a grant is, inside another statement. NULL if it is unknown, expired or spent, or if
 * the verifier isn't the secret of the device that started.
 */
export const accountOf = async (proof: GrantProof, now: number): Promise<Sql> =>
  sql`(SELECT google_sub FROM google_grants WHERE ${await isGood(proof, now)})`;

/**
 * Uses up a grant if `isDone` holds, and then gives a row. Put it last in the transaction of what the
 * grant is for: the statements before it need the account.
 */
export const spend = async (proof: GrantProof, now: number, isDone: Sql): Promise<Sql> =>
  sql`UPDATE google_grants SET google_sub = NULL WHERE ${await isGood(proof, now)} AND ${isDone}
      RETURNING challenge`;
