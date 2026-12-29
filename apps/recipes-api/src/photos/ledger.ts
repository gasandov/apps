import { isRecord } from '../guard/parse';
import type { Database } from '../sync/database';
import { prepare, sql, type Sql } from '../sync/sql';
import {
  DAILY_DOWNLOADS,
  DAILY_UPLOADS,
  DOWNLOADS_PER_COUNT,
  LOST_AFTER_MS,
  MAX_SPACE,
  MAX_TOTAL,
} from './limits';

/**
 * What the photos in R2 take up, kept in D1 (task S8). A photo's row comes before its files and goes
 * after them, so whatever is in R2 is always counted:
 *
 * - `uploading`: its bytes are reserved. If the upload is lost, a retry takes the row over, or else the
 *   cleanup deletes it.
 * - `stored`: both files are in R2. It never changes again, so a repeated upload has nothing to do.
 * - `deleting`: the cleanup is deleting its files. Nobody may upload them meanwhile.
 */

const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

type Counted = 'uploads' | 'downloads';

/** What a row of `photo_usage` has of the day. It may be of another day, or not exist. */
const countOf = (row: 'everyone' | 'own', what: Counted, day: string): Sql => ({
  text: `CASE WHEN ${row}.day >= ? THEN ${row}.${what} ELSE 0 END`,
  values: [day],
});

/** The token's device, with what its space and everyone have used, and the photo if there is one. */
const deviceAndPhoto = (tokenHash: string, photoId: string): Sql =>
  sql`sync_devices AS device
      LEFT JOIN photo_usage AS everyone ON everyone.owner = 'all'
      LEFT JOIN photo_usage AS own ON own.owner = device.space_id
      LEFT JOIN photos AS photo ON photo.space_id = device.space_id AND photo.photo_id = ${photoId}
    WHERE device.token_hash = ${tokenHash}`;

const UPLOAD_ANSWERS = [
  'stored',
  'busy',
  'shared_daily_limit',
  'daily_limit',
  'photos_full',
  'space_photos_full',
] as const;
/** `stored`: it already is. `busy`: it can't be uploaded now, but later. The rest are limits. */
export type UploadRefusal = (typeof UPLOAD_ANSWERS)[number];

/** Why a photo may not be uploaded, or NULL. A retry can't be larger than what was reserved. */
const uploadRefusal = (bytes: number, day: string): Sql => sql`CASE
    WHEN photo.state = 'stored' THEN 'stored'
    WHEN photo.state = 'deleting' OR photo.bytes < ${bytes} THEN 'busy'
    WHEN ${countOf('everyone', 'uploads', day)} >= ${DAILY_UPLOADS.all} THEN 'shared_daily_limit'
    WHEN ${countOf('own', 'uploads', day)} >= ${DAILY_UPLOADS.space} THEN 'daily_limit'
    WHEN photo.bytes IS NOT NULL THEN NULL
    WHEN COALESCE(everyone.bytes, 0) + ${bytes} > ${MAX_TOTAL} THEN 'photos_full'
    WHEN COALESCE(own.bytes, 0) + ${bytes} > ${MAX_SPACE} THEN 'space_photos_full'
  END`;

/** Adds to the counts of the space and of everyone. A clock still on the day before sets nothing back. */
const count = (
  spaceId: string,
  day: string,
  {
    bytes = sql`0`,
    uploads = 0,
    downloads = 0,
  }: Readonly<{ [What in Counted]?: number } & { bytes?: Sql }>,
  where = sql`true`,
): Sql => sql`INSERT INTO photo_usage (owner, bytes, day, uploads, downloads)
    SELECT owner, ${bytes}, ${day}, ${uploads}, ${downloads}
    FROM (SELECT 'all' AS owner UNION ALL SELECT ${spaceId}) WHERE ${where}
    ON CONFLICT (owner) DO UPDATE SET
      bytes = bytes + excluded.bytes,
      uploads = excluded.uploads + CASE WHEN day < excluded.day THEN 0 ELSE uploads END,
      downloads = excluded.downloads + CASE WHEN day < excluded.day THEN 0 ELSE downloads END,
      day = max(day, excluded.day)`;

const firstRow = (results: readonly unknown[] = []) => {
  const [row] = results;
  return isRecord(row) ? row : undefined;
};

export interface PhotoId {
  readonly spaceId: string;
  readonly photoId: string;
}

interface UploadRequest extends PhotoId {
  readonly tokenHash: string;
  readonly bytes: number;
}

/**
 * Reserves the bytes of a photo, so that it can be uploaded. All of it is one transaction and D1 runs
 * them one by one, so many uploads at once can't pass a limit together.
 */
export async function reserveUpload(
  db: Database,
  { tokenHash, spaceId, photoId, bytes }: UploadRequest,
  now = Date.now(),
): Promise<UploadRefusal | 'invalid_token' | 'reserved'> {
  const day = dayOf(now);
  const upload = crypto.randomUUID();
  const refusal = uploadRefusal(bytes, day);
  const source = deviceAndPhoto(tokenHash, photoId);
  const isMine = sql`space_id = ${spaceId} AND photo_id = ${photoId} AND upload = ${upload}`;
  const [asked] = await db.batch([
    prepare(db, sql`SELECT ${refusal} AS refusal FROM ${source}`),
    prepare(
      db,
      sql`INSERT INTO photos (space_id, photo_id, bytes, state, changed_at, upload)
        SELECT device.space_id, ${photoId}, ${bytes}, 'uploading', ${now}, ${upload}
        FROM ${source} AND ${refusal} IS NULL
        ON CONFLICT (space_id, photo_id) DO UPDATE SET
          changed_at = excluded.changed_at, upload = excluded.upload, attempts = attempts + 1`,
    ),
    // Each try counts as an upload, but the bytes only once.
    prepare(
      db,
      count(
        spaceId,
        day,
        {
          bytes: sql`(SELECT CASE attempts WHEN 1 THEN bytes ELSE 0 END FROM photos WHERE ${isMine})`,
          uploads: 1,
        },
        sql`EXISTS (SELECT 1 FROM photos WHERE ${isMine})`,
      ),
    ),
  ]);
  const row = firstRow(asked?.results);
  if (!row) return 'invalid_token';
  return UPLOAD_ANSWERS.find((answer) => answer === row.refusal) ?? 'reserved';
}

/**
 * Notes that both files are in R2. False if the space was deleted meanwhile: then nobody else will
 * delete them soon.
 */
export async function confirmUpload(db: Database, { spaceId, photoId }: PhotoId): Promise<boolean> {
  const { results } = await prepare(
    db,
    sql`UPDATE photos SET state = 'stored'
      WHERE space_id = ${spaceId} AND photo_id = ${photoId} AND state <> 'deleting'
        AND EXISTS (SELECT 1 FROM sync_spaces WHERE id = ${spaceId})
      RETURNING photo_id`,
  ).all();
  return results.length > 0;
}

export type DownloadAccess =
  | {
      readonly spaceId: string;
      /** The upload that its row says is stored, if any. */
      readonly upload?: string;
    }
  | { readonly error: 'invalid_token' | 'daily_limit' | 'shared_daily_limit' };

/** Whether the token's device may download a photo of its space now. It writes nothing. */
export async function askDownload(
  db: Database,
  tokenHash: string,
  photoId: string,
  now = Date.now(),
): Promise<DownloadAccess> {
  const day = dayOf(now);
  const { results } = await prepare(
    db,
    sql`SELECT device.space_id AS space_id, photo.upload AS upload,
        ${countOf('own', 'downloads', day)} AS own_downloads,
        ${countOf('everyone', 'downloads', day)} AS all_downloads
      FROM ${deviceAndPhoto(tokenHash, photoId)}`,
  ).all();
  const row = firstRow(results);
  if (typeof row?.space_id !== 'string') return { error: 'invalid_token' };
  if (Number(row.all_downloads) >= DAILY_DOWNLOADS.all) return { error: 'shared_daily_limit' };
  if (Number(row.own_downloads) >= DAILY_DOWNLOADS.space) return { error: 'daily_limit' };
  return {
    spaceId: row.space_id,
    ...(typeof row.upload === 'string' && { upload: row.upload }),
  };
}

/** Counts a download: one in `DOWNLOADS_PER_COUNT`, by chance, stands for all of them. */
export async function countDownload(
  db: Database,
  spaceId: string,
  random = Math.random(),
  now = Date.now(),
): Promise<void> {
  if (random * DOWNLOADS_PER_COUNT >= 1) return;
  await prepare(db, count(spaceId, dayOf(now), { downloads: DOWNLOADS_PER_COUNT })).all();
}

/**
 * For a stored photo that R2 doesn't have, as after someone deleted it by hand: lets a device upload it
 * again. Not if another upload has taken its row since `upload` was read.
 */
export async function forgetStored(
  db: Database,
  { spaceId, photoId }: PhotoId,
  upload: string,
  now = Date.now(),
): Promise<void> {
  await prepare(
    db,
    sql`UPDATE photos SET state = 'uploading', changed_at = ${now}
      WHERE space_id = ${spaceId} AND photo_id = ${photoId} AND state = 'stored'
        AND upload = ${upload}`,
  ).all();
}

function photoIds(results: readonly unknown[]): PhotoId[] {
  return results.flatMap((row) =>
    isRecord(row) && typeof row.space_id === 'string' && typeof row.photo_id === 'string'
      ? [{ spaceId: row.space_id, photoId: row.photo_id }]
      : [],
  );
}

/** Some photos of a space, in order, after the one given. */
export async function photosOf(
  db: Database,
  spaceId: string,
  limit: number,
  after = '',
): Promise<PhotoId[]> {
  const { results } = await prepare(
    db,
    sql`SELECT space_id, photo_id FROM photos WHERE space_id = ${spaceId} AND photo_id > ${after}
      ORDER BY photo_id LIMIT ${limit}`,
  ).all();
  return photoIds(results);
}

/** Makes the bytes of everyone what `photos` says. It reads that whole table. */
const recountAll = sql`INSERT INTO photo_usage (owner, bytes, day, uploads, downloads)
    SELECT 'all', COALESCE(SUM(bytes), 0), '', 0, 0 FROM photos WHERE true
    ON CONFLICT (owner) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes`;

const bytesOfOwner = sql`(
    SELECT COALESCE(SUM(photos.bytes), 0) FROM photos WHERE photos.space_id = photo_usage.owner
  )`;

/**
 * Forgets the photos of a deleted space, once their files are gone. Those that were being uploaded a
 * moment ago stay for the cleanup, as their files may still get to R2.
 */
export async function forgetSpace(db: Database, spaceId: string, now = Date.now()): Promise<void> {
  await db.batch([
    prepare(
      db,
      sql`DELETE FROM photos WHERE space_id = ${spaceId}
        AND (state = 'stored' OR changed_at < ${now - LOST_AFTER_MS})`,
    ),
    prepare(db, sql`DELETE FROM photo_usage WHERE owner = ${spaceId}`),
    prepare(db, recountAll),
  ]);
}

/**
 * Marks as `deleting` some photos that nobody can use: uploads that were lost, those of spaces that no
 * longer exist, and those that an earlier cleanup left halfway.
 */
export async function claimLost(db: Database, limit: number, now: number): Promise<PhotoId[]> {
  const { results } = await prepare(
    db,
    sql`UPDATE photos SET state = 'deleting', changed_at = ${now}
      WHERE (space_id, photo_id) IN (
        SELECT space_id, photo_id FROM photos WHERE changed_at < ${now - LOST_AFTER_MS}
          AND (state <> 'stored' OR space_id NOT IN (SELECT id FROM sync_spaces))
        LIMIT ${limit}
      )
      RETURNING space_id, photo_id`,
  ).all();
  return photoIds(results);
}

/** Forgets what `claimLost` marked at that time, once its files are gone. */
export async function forgetClaimed(db: Database, claimedAt: number): Promise<void> {
  await prepare(
    db,
    sql`DELETE FROM photos WHERE state = 'deleting' AND changed_at = ${claimedAt}`,
  ).all();
}

/** Corrects the bytes of every space and of everyone. It writes only what was wrong. */
export async function recount(db: Database): Promise<void> {
  await db.batch([
    prepare(
      db,
      sql`DELETE FROM photo_usage WHERE owner <> 'all' AND owner NOT IN (SELECT id FROM sync_spaces)`,
    ),
    prepare(
      db,
      sql`UPDATE photo_usage SET bytes = ${bytesOfOwner}
        WHERE owner <> 'all' AND bytes <> ${bytesOfOwner}`,
    ),
    prepare(db, recountAll),
  ]);
}
