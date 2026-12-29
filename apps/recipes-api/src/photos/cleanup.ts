import type { Database } from '../sync/database';
import { DATABASE_MS, within } from '../sync/time-limit';
import { type Bucket, DELETED_AT_ONCE, filesOf } from './bucket';
import {
  claimLost,
  confirmUpload,
  countSpaces,
  forgetClaimed,
  forgetPhotosOf,
  forgetUsageOf,
  goneSpaces,
  type LostPhoto,
  lostPhotos,
  type PhotoId,
  photosOf,
  recount,
} from './ledger';
import { LOST_PER_CLEANUP } from './limits';

/** More spaces with photos than this don't disappear by themselves: the table must be wrong. */
export const MOST_GONE_SPACES = 20;

/**
 * Batches of photos of spaces that are gone in one cleanup; the next one goes on. Each takes up to 4 calls
 * to D1 and R2, and the lost uploads up to 630 (3 for each of `LOST_PER_CLEANUP`, and a few for each
 * group). Cloudflare allows 1,000, and the last one corrects the counts.
 */
export const GONE_BATCHES = 80;

/** Lost uploads to look for in R2 at once. */
const LOOKED_AT_ONCE = 20;

export const deleteFiles = (bucket: Bucket, photos: readonly PhotoId[]) =>
  within(
    DATABASE_MS,
    bucket.delete(
      photos.flatMap(({ spaceId, photoId }) => Object.values(filesOf(spaceId, photoId))),
    ),
  );

/**
 * Deletes all the photos of a space that no longer exists in D1, so nobody can start another upload.
 * Whoever is ending one sees that the space is gone and deletes it (routes.ts). It can be repeated, and
 * goes on where it stopped. Returns how many batches it took, which are never more than `batches`.
 */
export async function deletePhotosOf(
  db: Database,
  bucket: Bucket,
  spaceId: string,
  now = Date.now(),
  batches = Infinity,
): Promise<number> {
  let after = '';
  for (let batch = 1; batch <= batches; batch++) {
    const photos = await within(DATABASE_MS, photosOf(db, spaceId, DELETED_AT_ONCE, after));
    const last = photos.at(-1)?.photoId;
    if (last !== undefined) {
      await deleteFiles(bucket, photos);
      await within(DATABASE_MS, forgetPhotosOf(db, spaceId, after, last, now));
      after = last;
    }
    if (photos.length < DELETED_AT_ONCE) {
      await within(DATABASE_MS, forgetUsageOf(db, spaceId));
      return batch;
    }
  }
  return batches;
}

/**
 * Deletes the photos of spaces that no longer exist, which are few: a space deletes its own. R2 has no
 * way back, so if many are gone, or as many as there are left, the table of spaces is taken for wrong and
 * no stored photo is deleted. It may have been emptied, and a new space created since then.
 * Only spaces with stored photos count for that. An upload can't be confirmed once its space is gone,
 * so nobody can leave such spaces behind on purpose to stop the cleanup.
 */
async function deleteGoneSpaces(db: Database, bucket: Bucket, now: number): Promise<void> {
  const gone = await goneSpaces(db);
  if (gone.length === 0) return;
  const existing = await countSpaces(db);
  const withPhotos = gone.filter(({ hasStored }) => hasStored);
  const isTableWrong = withPhotos.length > MOST_GONE_SPACES || withPhotos.length >= existing;
  if (isTableWrong) {
    console.error(
      `Kept the photos of ${withPhotos.length} spaces that are gone, with ${existing} left`,
    );
  }
  let batches = GONE_BATCHES;
  for (const { spaceId } of isTableWrong ? gone.filter(({ hasStored }) => !hasStored) : gone) {
    batches -= await deletePhotosOf(db, bucket, spaceId, now, batches);
  }
}

/** The photo is stored after its thumbnail, so most lost uploads need only the first look. */
async function isWhole(bucket: Bucket, { spaceId, photoId }: PhotoId): Promise<boolean> {
  const { photo, thumbnail } = filesOf(spaceId, photoId);
  return (await bucket.head(photo)) !== null && (await bucket.head(thumbnail)) !== null;
}

/**
 * Ends what stopped halfway. An upload whose files are both in R2 only lacked the confirmation, or lost
 * it when D1 was restored to an earlier time, or its room stopped before it deleted them. So it is
 * confirmed. The rest are deleted.
 */
async function endLost(
  db: Database,
  bucket: Bucket,
  photos: readonly LostPhoto[],
  now: number,
): Promise<void> {
  const checked = await Promise.all(
    photos.map(async (photo) => ({
      photo,
      isStored: !photo.isDeleting && (await isWhole(bucket, photo)),
    })),
  );
  for (const { photo, isStored } of checked) {
    if (isStored) await confirmUpload(db, photo);
  }
  const lost = checked.filter(({ isStored }) => !isStored).map(({ photo }) => photo);
  const claimed = await claimLost(db, lost, now);
  if (claimed.length === 0) return;
  await deleteFiles(bucket, claimed);
  await forgetClaimed(db, claimed, now);
}

/**
 * Runs a few times a day (`triggers` in wrangler.jsonc). Deletes the photos of uploads that were lost
 * and of spaces that no longer exist, and corrects the counts. It never deletes a stored photo of a
 * space that exists: only its room does (`sync/room-photos.ts`).
 */
export async function cleanUpPhotos(db: Database, bucket: Bucket, now = Date.now()): Promise<void> {
  try {
    await deleteGoneSpaces(db, bucket, now);
    const lost = await lostPhotos(db, LOST_PER_CLEANUP, now);
    for (let start = 0; start < lost.length; start += LOOKED_AT_ONCE) {
      await endLost(db, bucket, lost.slice(start, start + LOOKED_AT_ONCE), now);
    }
  } finally {
    await recount(db);
  }
}
