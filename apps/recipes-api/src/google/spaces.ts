import { isRecord } from '../guard/parse';
import type { Database, QueryResult } from '../sync/database';
import { hashSecret, newCode, newToken } from '../sync/secrets';
import { prepare, sql, type Sql } from '../sync/sql';
import { accountOf, spend, type GrantProof } from './grants';

/**
 * Entering a space with a Google account (decision 0024). An account has one space at most, and a
 * space one account: the keys of `google_links` see to it.
 *
 * Each of these is one transaction that spends the grant last, and only if it did what was asked. So
 * the grant is spent exactly when it is done, and any other answer has changed nothing: the app may
 * ask the person and use the same grant again.
 */

type Refusal<Reason extends string> = { readonly error: Reason | 'invalid_grant' };

const spaceOfAccount = (account: Sql) =>
  sql`(SELECT space_id FROM google_links WHERE google_sub = ${account})`;
const spaceOfDevice = (tokenHash: string) =>
  sql`(SELECT space_id FROM sync_devices WHERE token_hash = ${tokenHash})`;
const deviceExists = (tokenHash: string) =>
  sql`EXISTS (SELECT 1 FROM sync_devices WHERE token_hash = ${tokenHash})`;

/** The first row of a statement. Its columns are NULL when there is nothing. */
function firstRow(result: QueryResult | undefined): Record<string, unknown> {
  const [row] = result?.results ?? [];
  return isRecord(row) ? row : {};
}

/**
 * Adds the device to the account's space. `leaving` is its token in another space, if it has one: that
 * one stays good, so that nothing is lost if this answer never arrives, and its space is marked for its
 * other devices, unless it has an account of its own: then it is a place to stay. If it is of this same space nothing changes, as replacing it could leave the device
 * without any.
 */
export async function enterWithGoogle(
  db: Database,
  proof: GrantProof,
  deviceId: string,
  leaving?: string,
  now = Date.now(),
): Promise<
  | { readonly token: string; readonly spaceId: string }
  | Refusal<'account_without_space' | 'already_here'>
> {
  const token = newToken();
  const tokenHash = await hashSecret(token);
  const account = await accountOf(proof, now);
  const left = spaceOfDevice(leaving === undefined ? '' : await hashSecret(leaving));
  const target = spaceOfAccount(account);
  const [before, , , , spent] = await db.batch([
    prepare(db, sql`SELECT ${account} AS account, ${target} AS target`),
    prepare(
      db,
      sql`DELETE FROM sync_devices
          WHERE space_id = ${target} AND device_id = ${deviceId} AND space_id IS NOT ${left}`,
    ),
    prepare(
      db,
      sql`INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at, by_google)
          SELECT ${crypto.randomUUID()}, space_id, ${deviceId}, ${tokenHash}, ${now}, 1
          FROM google_links WHERE google_sub = ${account} AND space_id IS NOT ${left}`,
    ),
    prepare(
      db,
      sql`UPDATE sync_spaces SET moved_at = ${now} WHERE id = ${left} AND ${deviceExists(tokenHash)}
          AND NOT EXISTS (SELECT 1 FROM google_links WHERE space_id = ${left})`,
    ),
    prepare(db, await spend(proof, now, deviceExists(tokenHash))),
  ]);
  const { account: known, target: spaceId } = firstRow(before);
  if (spent?.results.length && typeof spaceId === 'string') return { token, spaceId };
  if (known === null) return { error: 'invalid_grant' };
  return { error: spaceId === null ? 'account_without_space' : 'already_here' };
}

/** Creates a space for an account that has none, with its first code and device. */
export async function createWithGoogle(
  db: Database,
  proof: GrantProof,
  deviceId: string,
  now = Date.now(),
): Promise<{ readonly code: string; readonly token: string } | Refusal<'account_has_space'>> {
  const spaceId = crypto.randomUUID();
  const code = newCode();
  const token = newToken();
  const account = await accountOf(proof, now);
  const isCreated = sql`EXISTS (SELECT 1 FROM sync_spaces WHERE id = ${spaceId})`;
  const results = await db.batch([
    prepare(db, sql`SELECT ${account} AS account`),
    prepare(
      db,
      sql`INSERT INTO sync_spaces (id, created_at) SELECT ${spaceId}, ${now}
          WHERE ${account} IS NOT NULL AND ${spaceOfAccount(account)} IS NULL`,
    ),
    prepare(
      db,
      sql`INSERT INTO google_links (google_sub, space_id, created_at)
          SELECT ${account}, ${spaceId}, ${now} WHERE ${isCreated}`,
    ),
    prepare(
      db,
      sql`INSERT INTO sync_codes (code_hash, space_id, created_at)
          SELECT ${await hashSecret(code)}, ${spaceId}, ${now} WHERE ${isCreated}`,
    ),
    prepare(
      db,
      sql`INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at, by_google)
          SELECT ${crypto.randomUUID()}, ${spaceId}, ${deviceId}, ${await hashSecret(token)}, ${now}, 1
          WHERE ${isCreated}`,
    ),
    prepare(db, await spend(proof, now, isCreated)),
  ]);
  if (results.at(-1)?.results.length) return { code, token };
  return { error: firstRow(results[0]).account === null ? 'invalid_grant' : 'account_has_space' };
}

/** Links the space of the token's device to the account. Good too if they were linked already. */
export async function linkGoogle(
  db: Database,
  proof: GrantProof,
  token: string,
  now = Date.now(),
): Promise<
  { readonly linked: true } | Refusal<'invalid_token' | 'account_has_space' | 'space_has_account'>
> {
  const tokenHash = await hashSecret(token);
  const account = await accountOf(proof, now);
  const own = spaceOfDevice(tokenHash);
  const isLinked = sql`EXISTS (
    SELECT 1 FROM google_links WHERE google_sub = ${account} AND space_id = ${own})`;
  const results = await db.batch([
    prepare(
      db,
      sql`SELECT ${account} AS account, ${own} AS own, ${spaceOfAccount(account)} AS target`,
    ),
    prepare(
      db,
      sql`INSERT INTO google_links (google_sub, space_id, created_at)
          SELECT ${account}, space_id, ${now} FROM sync_devices
          WHERE token_hash = ${tokenHash} AND ${account} IS NOT NULL
          ON CONFLICT DO NOTHING`,
    ),
    prepare(
      db,
      sql`UPDATE sync_devices SET by_google = 1 WHERE token_hash = ${tokenHash} AND ${isLinked}`,
    ),
    // It is the account's own space now, so nobody has to leave it.
    prepare(
      db,
      sql`UPDATE sync_spaces SET moved_at = NULL
          WHERE id = ${own} AND moved_at IS NOT NULL AND ${isLinked}`,
    ),
    prepare(db, await spend(proof, now, isLinked)),
  ]);
  if (results.at(-1)?.results.length) return { linked: true };
  const { account: known, own: space, target } = firstRow(results[0]);
  if (space === null) return { error: 'invalid_token' };
  if (known === null) return { error: 'invalid_grant' };
  return { error: target === null ? 'space_has_account' : 'account_has_space' };
}

/**
 * Takes the account away from the space of the token's device. All its devices stay in. Says whether
 * the token is good: having nothing to take away is fine, as when the first answer was lost.
 */
export async function unlinkGoogle(db: Database, token: string): Promise<boolean> {
  const own = spaceOfDevice(await hashSecret(token));
  const [found] = await db.batch([
    prepare(db, sql`SELECT ${own} AS own`),
    prepare(db, sql`DELETE FROM google_links WHERE space_id = ${own}`),
    // Or they would count as devices of the next account.
    prepare(
      db,
      sql`UPDATE sync_devices SET by_google = 0 WHERE space_id = ${own} AND by_google = 1`,
    ),
  ]);
  return typeof firstRow(found).own === 'string';
}
