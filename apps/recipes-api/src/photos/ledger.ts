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
 *   cleanup deletes it. Two uploads of one id at once can end with a file of each: the app must never
 *   give an id to another picture.
 * - `stored`: both files are in R2, so a repeated upload has nothing to do.
 * - `deleting`: the cleanup is deleting its files. Nobody may upload them meanwhile.
 * - `leaving`: the same, by the space's room (`sync/room-photos.ts`). If it stops halfway, the cleanup
 *   makes it `stored` again if both files are still there, as only the room knows if it may go.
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
    WHEN photo.state IN ('deleting', 'leaving') OR photo.bytes < ${bytes} THEN 'busy'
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
      /** The last upload of its row, only if it was already stored: one on its way may end meanwhile. */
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
    sql`SELECT device.space_id AS space_id,
        CASE photo.state WHEN 'stored' THEN photo.upload END AS upload,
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

/** Some photos of a space, in order, after the one given. */
export async function photosOf(
  db: Database,
  spaceId: string,
  limit: number,
  after: string,
): Promise<PhotoId[]> {
  const { results } = await prepare(
    db,
    sql`SELECT photo_id FROM photos WHERE space_id = ${spaceId} AND photo_id > ${after}
      ORDER BY photo_id LIMIT ${limit}`,
  ).all();
  return results.flatMap((row) =>
    isRecord(row) && typeof row.photo_id === 'string' ? [{ spaceId, photoId: row.photo_id }] : [],
  );
}

/**
 * Forgets some photos of a deleted space, once their files are gone: those after one id and up to
 * another. Those that were being uploaded a moment ago stay for the cleanup, as their files may still
 * get to R2.
 */
export async function forgetPhotosOf(
  db: Database,
  spaceId: string,
  after: string,
  last: string,
  now: number,
): Promise<void> {
  await prepare(
    db,
    sql`DELETE FROM photos WHERE space_id = ${spaceId} AND photo_id > ${after} AND photo_id <= ${last}
      AND (state = 'stored' OR changed_at < ${now - LOST_AFTER_MS})`,
  ).all();
}

/**
 * Forgets the counts of a deleted space. The bytes of everyone stay too high until the next cleanup: to
 * sum them again reads all photos, too much to do for each space.
 */
export async function forgetUsageOf(db: Database, spaceId: string): Promise<void> {
  await prepare(db, sql`DELETE FROM photo_usage WHERE owner = ${spaceId}`).all();
}

/** The spaces that have photos and no longer exist, and whether any of their photos was stored. */
export async function goneSpaces(
  db: Database,
): Promise<Readonly<{ spaceId: string; hasStored: boolean }>[]> {
  const { results } = await prepare(
    db,
    sql`SELECT space_id, max(state = 'stored') AS has_stored FROM photos
      WHERE space_id NOT IN (SELECT id FROM sync_spaces) GROUP BY space_id`,
  ).all();
  return results.flatMap((row) =>
    isRecord(row) && typeof row.space_id === 'string'
      ? [{ spaceId: row.space_id, hasStored: row.has_stored === 1 }]
      : [],
  );
}

export async function countSpaces(db: Database): Promise<number> {
  const { results } = await prepare(db, sql`SELECT COUNT(*) AS spaces FROM sync_spaces`).all();
  const [row] = results;
  return isRecord(row) ? Number(row.spaces) : 0;
}

/** A photo that isn't stored, as it was when it was read. */
export interface LostPhoto extends PhotoId {
  readonly upload: string;
  readonly changedAt: number;
  /** An earlier cleanup already decided to delete it, and didn't end. */
  readonly isDeleting: boolean;
}

/** Some photos, of spaces that exist, whose upload or deletion stopped halfway a while ago. */
export async function lostPhotos(db: Database, limit: number, now: number): Promise<LostPhoto[]> {
  const { results } = await prepare(
    db,
    sql`SELECT space_id, photo_id, upload, changed_at, state FROM photos
      WHERE state <> 'stored' AND changed_at < ${now - LOST_AFTER_MS}
        AND space_id IN (SELECT id FROM sync_spaces)
      LIMIT ${limit}`,
  ).all();
  return results.flatMap((row) =>
    isRecord(row) &&
    typeof row.space_id === 'string' &&
    typeof row.photo_id === 'string' &&
    typeof row.upload === 'string'
      ? [
          {
            spaceId: row.space_id,
            photoId: row.photo_id,
            upload: row.upload,
            changedAt: Number(row.changed_at),
            isDeleting: row.state === 'deleting',
          },
        ]
      : [],
  );
}

/**
 * Marks these photos as `deleting`, but for those that someone has begun to upload again. Returns the
 * ones that it marked.
 */
export async function claimLost(
  db: Database,
  photos: readonly LostPhoto[],
  now: number,
): Promise<LostPhoto[]> {
  if (photos.length === 0) return [];
  const answers = await db.batch(
    photos.map(({ spaceId, photoId, upload, changedAt }) =>
      prepare(
        db,
        sql`UPDATE photos SET state = 'deleting', changed_at = ${now}
          WHERE space_id = ${spaceId} AND photo_id = ${photoId} AND state <> 'stored'
            AND upload = ${upload} AND changed_at = ${changedAt}
          RETURNING photo_id`,
      ),
    ),
  );
  return photos.filter((_photo, index) => answers[index]?.results.length);
}

/** Forgets what `claimLost` marked at that time, once its files are gone. */
export async function forgetClaimed(
  db: Database,
  photos: readonly PhotoId[],
  claimedAt: number,
): Promise<void> {
  if (photos.length === 0) return;
  await db.batch(
    photos.map(({ spaceId, photoId }) =>
      prepare(
        db,
        sql`DELETE FROM photos WHERE space_id = ${spaceId} AND photo_id = ${photoId}
          AND state = 'deleting' AND changed_at = ${claimedAt}`,
      ),
    ),
  );
}

/** The stored photos of a space, by id, and whether its room left any halfway. One read of each photo. */
export async function storedPhotosOf(
  db: Database,
  spaceId: string,
): Promise<Readonly<{ stored: string[]; isAnyLeaving: boolean }>> {
  const { results } = await prepare(
    db,
    sql`SELECT photo_id, state FROM photos
      WHERE space_id = ${spaceId} AND state IN ('stored', 'leaving')`,
  ).all();
  const isLeft = (row: unknown) => isRecord(row) && row.state === 'leaving';
  return {
    stored: photoIdsIn(results.filter((row) => !isLeft(row))),
    isAnyLeaving: results.some(isLeft),
  };
}

const photoIdsIn = (results: readonly unknown[]): string[] =>
  results.flatMap((row) =>
    isRecord(row) && typeof row.photo_id === 'string' ? [row.photo_id] : [],
  );

/** Some photos of a space, that its room marked at `markedAt`. The ids go as one value: D1 takes 100. */
interface Leaving {
  readonly spaceId: string;
  readonly photoIds: readonly string[];
  readonly markedAt: number;
}

const isLeaving = ({ spaceId, photoIds, markedAt }: Leaving): Sql => sql`space_id = ${spaceId}
  AND photo_id IN (SELECT value FROM json_each(${JSON.stringify(photoIds)}))
  AND state = 'leaving' AND changed_at = ${markedAt}`;

/**
 * Marks these photos as `leaving`, if they are stored, and if nothing changed in them after `unchangedSince`.
 * Returns those that it marked.
 *
 * `changed_at` is when the last upload started, or when something went wrong later: `forgetStored`, or this
 * mark if the photo stayed after all. So it never makes a photo look older than its last upload. Each
 * deletion that fails makes it look newer, which only keeps it for longer.
 */
export async function markLeaving(
  db: Database,
  { spaceId, photoIds, markedAt }: Leaving,
  unchangedSince = Number.MAX_SAFE_INTEGER,
): Promise<string[]> {
  const { results } = await prepare(
    db,
    sql`UPDATE photos SET state = 'leaving', changed_at = ${markedAt}
      WHERE space_id = ${spaceId} AND state = 'stored' AND changed_at <= ${unchangedSince}
        AND photo_id IN (SELECT value FROM json_each(${JSON.stringify(photoIds)}))
      RETURNING photo_id`,
  ).all();
  return photoIdsIn(results);
}

/** Those that `markLeaving` marked stay after all. */
export async function keepLeaving(db: Database, photos: Leaving): Promise<void> {
  await prepare(db, sql`UPDATE photos SET state = 'stored' WHERE ${isLeaving(photos)}`).all();
}

/** Forgets those that `markLeaving` marked, once their files are gone, and what they took up. */
export async function forgetLeaving(db: Database, photos: Leaving): Promise<void> {
  await db.batch([
    prepare(
      db,
      sql`UPDATE photo_usage SET bytes = max(0, bytes -
          (SELECT COALESCE(SUM(bytes), 0) FROM photos WHERE ${isLeaving(photos)}))
        WHERE owner IN ('all', ${photos.spaceId})`,
    ),
    prepare(db, sql`DELETE FROM photos WHERE ${isLeaving(photos)}`),
  ]);
}

/**
 * Corrects the bytes of every space and of everyone. It reads all photos, once, and writes only what
 * was wrong.
 */
export async function recount(db: Database): Promise<void> {
  await db.batch([
    prepare(
      db,
      sql`INSERT INTO photo_usage (owner, bytes, day, uploads, downloads)
        SELECT space_id, SUM(bytes), '', 0, 0 FROM photos WHERE true GROUP BY space_id
        ON CONFLICT (owner) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes`,
    ),
    prepare(
      db,
      sql`UPDATE photo_usage SET bytes = 0 WHERE owner <> 'all' AND bytes <> 0
        AND NOT EXISTS (SELECT 1 FROM photos WHERE space_id = owner)`,
    ),
    prepare(
      db,
      sql`DELETE FROM photo_usage WHERE owner <> 'all' AND bytes = 0
        AND owner NOT IN (SELECT id FROM sync_spaces)`,
    ),
    prepare(
      db,
      sql`INSERT INTO photo_usage (owner, bytes, day, uploads, downloads)
        SELECT 'all', COALESCE(SUM(bytes), 0), '', 0, 0 FROM photo_usage WHERE owner <> 'all'
        ON CONFLICT (owner) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes`,
    ),
  ]);
}
