import { isRecord } from '../guard/parse';
import type { Database, QueryResult } from './database';
import { hashSecret, newCode, newToken } from './secrets';

/** The space in the first row of a statement that gives `space_id`, or undefined without rows. */
function returnedSpace(result: QueryResult | undefined): string | undefined {
  const row = result?.results[0];
  return isRecord(row) && typeof row.space_id === 'string' ? row.space_id : undefined;
}

/** Creates a space with its first code and device. The secrets are returned once and never stored. */
export async function createSpace(
  db: Database,
  deviceId: string,
): Promise<{ code: string; token: string }> {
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
        'INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(crypto.randomUUID(), spaceId, deviceId, await hashSecret(token), now),
  ]);
  return { code, token };
}

/**
 * Adds a device to the code's space and returns its token and space, or undefined for an unknown code.
 * A device that joins the same space again gets a new token and its old one stops working.
 * The code is looked up inside the transaction, so one replaced at the same moment lets nobody in.
 */
export async function joinSpace(
  db: Database,
  code: string,
  deviceId: string,
): Promise<{ token: string; spaceId: string } | undefined> {
  const token = newToken();
  const codeHash = await hashSecret(code);
  const results = await db.batch([
    db
      .prepare(
        `DELETE FROM sync_devices
         WHERE space_id = (SELECT space_id FROM sync_codes WHERE code_hash = ?) AND device_id = ?`,
      )
      .bind(codeHash, deviceId),
    db
      .prepare(
        `INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at)
         SELECT ?, space_id, ?, ?, ? FROM sync_codes WHERE code_hash = ?
         RETURNING space_id`,
      )
      .bind(crypto.randomUUID(), deviceId, await hashSecret(token), Date.now(), codeHash),
  ]);
  const spaceId = returnedSpace(results[1]);
  return spaceId ? { token, spaceId } : undefined;
}

/**
 * Gives the device's space a new code, cancels the old ones and disconnects every other device.
 * Returns undefined, changing nothing, if the token is not (or no longer) valid: each statement
 * looks the device up again, so two devices replacing the code at once can't both win.
 *
 * The link to a Google account goes too, unless this device got in with that account: whoever was just
 * disconnected could come back with it. `googleRemoved` says so.
 */
export async function replaceCode(
  db: Database,
  token: string,
): Promise<{ code: string; spaceId: string; googleRemoved: boolean } | undefined> {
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
    db
      .prepare(
        `DELETE FROM google_links WHERE space_id =
           (SELECT space_id FROM sync_devices WHERE token_hash = ? AND by_google = 0)
         RETURNING space_id`,
      )
      .bind(tokenHash),
  ]);
  const spaceId = returnedSpace(results[2]);
  const googleRemoved = returnedSpace(results[3]) !== undefined;
  return spaceId ? { code, spaceId, googleRemoved } : undefined;
}

/** The space of the token's device, or undefined if the token is not (or no longer) valid. */
export async function spaceOf(db: Database, token: string): Promise<string | undefined> {
  const found = await db
    .prepare('SELECT space_id FROM sync_devices WHERE token_hash = ?')
    .bind(await hashSecret(token))
    .all();
  return returnedSpace(found);
}

/**
 * Revokes the device's token. The space stays, so its code still works. Undefined if unknown. With
 * `hasMoved` the device is now in the space of a Google account, which the others hear with their next
 * ticket, unless this space has an account of its own: then it is a place to stay.
 */
export async function disconnectDevice(
  db: Database,
  token: string,
  hasMoved = false,
): Promise<{ spaceId: string } | undefined> {
  const tokenHash = await hashSecret(token);
  const remove = db
    .prepare('DELETE FROM sync_devices WHERE token_hash = ? RETURNING space_id')
    .bind(tokenHash);
  const mark = db
    .prepare(
      `UPDATE sync_spaces SET moved_at = ?
       WHERE id = (SELECT space_id FROM sync_devices WHERE token_hash = ?)
         AND NOT EXISTS (SELECT 1 FROM google_links WHERE space_id = sync_spaces.id)`,
    )
    .bind(Date.now(), tokenHash);
  const spaceId = returnedSpace((await db.batch(hasMoved ? [mark, remove] : [remove])).at(-1));
  return spaceId ? { spaceId } : undefined;
}
