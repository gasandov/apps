import type { Database } from '../sync/database';
import { DATABASE_MS, within } from '../sync/time-limit';
import { type Bucket, DELETED_AT_ONCE, filesOf } from './bucket';
import { claimLost, forgetClaimed, forgetSpace, type PhotoId, photosOf, recount } from './ledger';

/** Rounds of one cleanup. What is left waits for the next one. */
const MAX_ROUNDS = 5;

const deleteFiles = (bucket: Bucket, photos: readonly PhotoId[]) =>
  within(
    DATABASE_MS,
    bucket.delete(
      photos.flatMap(({ spaceId, photoId }) => Object.values(filesOf(spaceId, photoId))),
    ),
  );

/**
 * Deletes all the photos of a space that no longer exists in D1, so nobody can start another upload.
 * Whoever is ending one sees that the space is gone and deletes it (routes.ts). It can be repeated.
 */
export async function deletePhotosOf(db: Database, bucket: Bucket, spaceId: string): Promise<void> {
  let after: string | undefined;
  for (;;) {
    const photos = await within(DATABASE_MS, photosOf(db, spaceId, DELETED_AT_ONCE, after));
    after = photos.at(-1)?.photoId;
    if (after === undefined) break;
    await deleteFiles(bucket, photos);
  }
  await within(DATABASE_MS, forgetSpace(db, spaceId));
}

/**
 * Runs a few times a day (`triggers` in wrangler.jsonc). Deletes the photos that nobody can use, those
 * of uploads that were lost and of spaces that no longer exist, and corrects the counts. It never
 * touches a stored photo of a space that exists.
 */
export async function cleanUpPhotos(db: Database, bucket: Bucket, now = Date.now()): Promise<void> {
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const lost = await claimLost(db, DELETED_AT_ONCE, now);
    if (lost.length === 0) break;
    await deleteFiles(bucket, lost);
    await forgetClaimed(db, now);
  }
  await recount(db);
}
