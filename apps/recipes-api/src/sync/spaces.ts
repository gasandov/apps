import type { Database, QueryResult } from './database';
import { hashSecret, newCode, newToken } from './secrets';

function hasRow(result: QueryResult | undefined): boolean {
  return result !== undefined && result.results.length > 0;
}

/** Creates a space with its first code and device. The secrets are returned once and never stored. */
export async function createSpace(db: Database): Promise<{ code: string; token: string }> {
  const spaceId = crypto.randomUUID();
  const code = newCode();
  const token = newToken();
  const now = Date.now();
  await db.batch([
    db.prepare('INSERT INTO sync_spaces (id, created_at) VALUES (?, ?)').bind(spaceId, now),
    db
      .prepare('INSERT INTO sync_codes (code_hash, space_id, created_at) VALUES (?, ?, ?)')
      .bind(await hashSecret(code), spaceId, now),
    db
      .prepare(
        'INSERT INTO sync_devices (id, space_id, token_hash, created_at) VALUES (?, ?, ?, ?)',
      )
      .bind(crypto.randomUUID(), spaceId, await hashSecret(token), now),
  ]);
  return { code, token };
}

/**
 * Adds a device to the code's space and returns its token, or undefined for an unknown code.
 * One statement, so a code replaced at the same moment can't let a device in.
 */
export async function joinSpace(db: Database, code: string): Promise<string | undefined> {
  const token = newToken();
  const added = await db
    .prepare(
      `INSERT INTO sync_devices (id, space_id, token_hash, created_at)
       SELECT ?, space_id, ?, ? FROM sync_codes WHERE code_hash = ?
       RETURNING id`,
    )
    .bind(crypto.randomUUID(), await hashSecret(token), Date.now(), await hashSecret(code))
    .all();
  return hasRow(added) ? token : undefined;
}

/**
 * Gives the device's space a new code, cancels the old ones and disconnects every other device.
 * Returns undefined, changing nothing, if the token is not (or no longer) valid: each statement
 * looks the device up again, so two devices replacing the code at once can't both win.
 */
export async function replaceCode(db: Database, token: string): Promise<string | undefined> {
  const code = newCode();
  const tokenHash = await hashSecret(token);
  const ownSpace = '(SELECT space_id FROM sync_devices WHERE token_hash = ?)';
  const results = await db.batch([
    db.prepare(`DELETE FROM sync_codes WHERE space_id = ${ownSpace}`).bind(tokenHash),
    db
      .prepare(`DELETE FROM sync_devices WHERE space_id = ${ownSpace} AND token_hash <> ?`)
      .bind(tokenHash, tokenHash),
    db
      .prepare(
        `INSERT INTO sync_codes (code_hash, space_id, created_at)
         SELECT ?, space_id, ? FROM sync_devices WHERE token_hash = ?
         RETURNING space_id`,
      )
      .bind(await hashSecret(code), Date.now(), tokenHash),
  ]);
  return hasRow(results[2]) ? code : undefined;
}

/** Revokes the device's token. The space stays, so its code still works. False if unknown. */
export async function disconnectDevice(db: Database, token: string): Promise<boolean> {
  const removed = await db
    .prepare('DELETE FROM sync_devices WHERE token_hash = ? RETURNING id')
    .bind(await hashSecret(token))
    .all();
  return hasRow(removed);
}
