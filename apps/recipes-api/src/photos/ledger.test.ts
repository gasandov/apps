import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from '../sync/database';
import { createTestDatabase } from '../sync/test-database';
import { DELETED_AT_ONCE, filesOf } from './bucket';
import { cleanUpPhotos, deletePhotosOf, GONE_BATCHES, MOST_GONE_SPACES } from './cleanup';
import {
  askDownload,
  confirmUpload,
  countDownload,
  forgetStored,
  recount,
  reserveUpload,
} from './ledger';
import {
  DAILY_DOWNLOADS,
  DAILY_UPLOADS,
  DOWNLOADS_PER_COUNT,
  LOST_PER_CLEANUP,
  LOST_AFTER_MS,
  MAX_SPACE,
  MAX_TOTAL,
} from './limits';
import { createTestBucket } from './test-bucket';

/** The count of what is in R2, on the real tables. */

const NOW = Date.UTC(2026, 11, 28, 12);
const DAY = 24 * 60 * 60_000;
const MB = 1_000_000;

/** Two spaces with a device each, whose token has the hash `token <space>`. */
async function setup(beforeDelete?: () => Promise<void>) {
  const { db, rows } = createTestDatabase();
  const { bucket, files } = createTestBucket(beforeDelete);
  for (const id of ['mine', 'other']) {
    await db.batch([
      db.prepare('INSERT INTO sync_spaces (id, created_at) VALUES (?, 0)').bind(id),
      db
        .prepare(
          'INSERT INTO sync_devices (id, space_id, token_hash, created_at) VALUES (?, ?, ?, 0)',
        )
        .bind(`device ${id}`, id, `token ${id}`),
    ]);
  }
  const run = (query: string) => db.prepare(query).all();
  const reserve = (photoId: string, bytes = MB, spaceId = 'mine', now = NOW) =>
    reserveUpload(db, { tokenHash: `token ${spaceId}`, spaceId, photoId, bytes }, now);
  /** A whole upload. */
  async function store(photoId: string, spaceId = 'mine', now = NOW) {
    const answer = await reserve(photoId, MB, spaceId, now);
    if (answer !== 'reserved') return answer;
    for (const key of Object.values(filesOf(spaceId, photoId))) {
      await bucket.put(key, new Uint8Array());
    }
    return (await confirmUpload(db, { spaceId, photoId })) ? 'stored' : 'gone';
  }
  const usage = () =>
    Object.fromEntries(
      rows('SELECT * FROM photo_usage').map(({ owner, bytes, uploads, downloads }) => [
        owner,
        [bytes, uploads, downloads],
      ]),
    );
  const states = () => rows('SELECT photo_id, state FROM photos').map((row) => Object.values(row));
  return { db, rows, run, bucket, files, reserve, store, usage, states };
}

describe('reserving an upload', () => {
  it('counts the bytes once and each try, for the space and for everyone', async () => {
    const { reserve, store, usage, states } = await setup();
    expect(await reserve('a')).toBe('reserved');
    expect(await reserve('a')).toBe('reserved');
    expect(usage()).toEqual({ all: [MB, 2, 0], mine: [MB, 2, 0] });
    expect(await store('a')).toBe('stored');
    expect(await store('b', 'other')).toBe('stored');
    expect(usage()).toEqual({ all: [2 * MB, 4, 0], mine: [MB, 3, 0], other: [MB, 1, 0] });
    // Again, once it is there.
    expect(await reserve('a')).toBe('stored');
    expect(usage().all).toEqual([2 * MB, 4, 0]);
    expect(states()).toEqual([
      ['a', 'stored'],
      ['b', 'stored'],
    ]);
  });

  it('does not let a retry be larger than what it reserved', async () => {
    const { reserve, usage } = await setup();
    await reserve('a', MB);
    expect(await reserve('a', MB + 1)).toBe('busy');
    expect(await reserve('a', MB - 1)).toBe('reserved');
    expect(usage().mine).toEqual([MB, 2, 0]);
  });

  it('takes no unknown token, and writes nothing for it', async () => {
    const { db, usage, states } = await setup();
    const request = { tokenHash: 'other', spaceId: 'mine', photoId: 'a', bytes: 1 };
    expect(await reserveUpload(db, request)).toBe('invalid_token');
    expect([usage(), states()]).toEqual([{}, []]);
  });

  it.each([
    ['photos_full', 'all', MAX_TOTAL],
    ['space_photos_full', 'mine', MAX_SPACE],
  ])('says %s exactly at the limit, but lets a retry end', async (answer, owner, limit) => {
    const { run, reserve, usage } = await setup();
    await reserve('a');
    await run(`UPDATE photo_usage SET bytes = ${limit - MB} WHERE owner = '${owner}'`);
    expect(await reserve('b', MB + 1)).toBe(answer);
    expect(await reserve('b', MB)).toBe('reserved');
    expect(await reserve('c', 1)).toBe(answer);
    expect(await reserve('a', MB)).toBe('reserved');
    expect(usage()[owner]?.[0]).toBe(limit);
  });

  it.each([
    ['shared_daily_limit', 'all', DAILY_UPLOADS.all],
    ['daily_limit', 'mine', DAILY_UPLOADS.space],
  ])('says %s until the next day, also to retries', async (answer, owner, limit) => {
    const { run, reserve, usage } = await setup();
    await reserve('a');
    await run(`UPDATE photo_usage SET uploads = ${limit - 1} WHERE owner = '${owner}'`);
    expect(await reserve('b')).toBe('reserved');
    expect(await reserve('c')).toBe(answer);
    expect(await reserve('a')).toBe(answer);
    expect(await reserve('c', MB, 'other')).toBe(owner === 'all' ? answer : 'reserved');
    expect(await reserve('c', MB, 'mine', NOW + DAY)).toBe('reserved');
    expect(usage().mine).toEqual([3 * MB, 1, 0]);
    // A clock that is behind doesn't bring the day before back.
    expect(await reserve('d', MB, 'mine', NOW)).toBe('reserved');
    expect(usage().mine).toEqual([4 * MB, 2, 0]);
  });
});

it('stays within what is free each month, and each day', () => {
  const DAYS = 31;
  const cleanups = 4 * 2 * LOST_PER_CLEANUP; // Two reads each, four times a day.
  expect(MAX_TOTAL).toBeLessThan(10e9);
  expect(2 * DAILY_UPLOADS.all * DAYS).toBeLessThan(1e6);
  expect((DAILY_DOWNLOADS.all + cleanups) * DAYS).toBeLessThan(10e6);
  // The requests of all our Workers. Each may bring another before it, and sync needs the rest.
  expect(2 * (DAILY_DOWNLOADS.all + DAILY_UPLOADS.all)).toBeLessThanOrEqual(60_000);
});

describe('downloads', () => {
  it('counts one of many, as all of them', async () => {
    const { db, usage } = await setup();
    for (let index = 0; index < DOWNLOADS_PER_COUNT; index++) {
      await countDownload(db, 'mine', index / DOWNLOADS_PER_COUNT, NOW);
    }
    expect(usage()).toEqual({
      all: [0, 0, DOWNLOADS_PER_COUNT],
      mine: [0, 0, DOWNLOADS_PER_COUNT],
    });
  });

  it.each([
    ['shared_daily_limit', 'all', DAILY_DOWNLOADS.all],
    ['daily_limit', 'mine', DAILY_DOWNLOADS.space],
  ])('says %s until the next day', async (error, owner, limit) => {
    const { db, run } = await setup();
    const ask = (now = NOW) => askDownload(db, 'token mine', 'a', now);
    await countDownload(db, 'mine', 0, NOW);
    await run(`UPDATE photo_usage SET downloads = ${limit - 1} WHERE owner = '${owner}'`);
    expect(await ask()).toEqual({ spaceId: 'mine' });
    await countDownload(db, 'mine', 0, NOW);
    expect(await ask()).toEqual({ error });
    expect(await ask(NOW + DAY)).toEqual({ spaceId: 'mine' });
    expect(await askDownload(db, 'token', 'a', NOW)).toEqual({ error: 'invalid_token' });
  });

  it('lets a photo that R2 lost be uploaded again, unless someone just did', async () => {
    const { db, run, store, reserve, states } = await setup();
    await store('a');
    const access = await askDownload(db, 'token mine', 'a', NOW);
    const upload = 'upload' in access ? (access.upload ?? '') : '';
    await forgetStored(db, { spaceId: 'mine', photoId: 'a' }, 'an older one', NOW);
    expect(states()).toEqual([['a', 'stored']]);
    await forgetStored(db, { spaceId: 'mine', photoId: 'a' }, upload, NOW);
    expect(await reserve('a')).toBe('reserved');
    // Nor one that the cleanup is deleting.
    await run("UPDATE photos SET state = 'deleting', upload = 'x'");
    await forgetStored(db, { spaceId: 'mine', photoId: 'a' }, 'x', NOW);
    expect(states()).toEqual([['a', 'deleting']]);
  });
});

describe('the cleanup', () => {
  const LATER = NOW + LOST_AFTER_MS + 1;

  it('deletes only lost uploads and photos of spaces that are gone', async () => {
    const { db, run, bucket, files, reserve, store, usage, states } = await setup();
    await store('kept');
    await store('of a gone space', 'other');
    await reserve('lost');
    await bucket.put(filesOf('mine', 'lost').thumbnail, new Uint8Array());
    await reserve('retried');
    await reserve('retried', MB, 'mine', LATER);
    await run("DELETE FROM sync_spaces WHERE id = 'other'"); // As the API from before this would.
    await run("INSERT INTO sync_spaces (id, created_at) VALUES ('new', 0)");
    await cleanUpPhotos(db, bucket, LATER);
    expect(states()).toEqual([
      ['kept', 'stored'],
      ['retried', 'uploading'],
    ]);
    expect(files).toEqual(new Set(Object.values(filesOf('mine', 'kept'))));
    expect(usage()).toEqual({ all: [2 * MB, 5, 0], mine: [2 * MB, 4, 0] });
  });

  it('confirms an upload that is whole in R2, as after restoring D1', async () => {
    const { db, run, bucket, files, store, states } = await setup();
    await store('whole');
    await run("UPDATE photos SET state = 'uploading'");
    await cleanUpPhotos(db, bucket, LATER);
    expect(states()).toEqual([['whole', 'stored']]);
    // Without its thumbnail it isn't whole.
    await run("UPDATE photos SET state = 'uploading'");
    await bucket.delete([filesOf('mine', 'whole').thumbnail]);
    await cleanUpPhotos(db, bucket, LATER);
    expect([states(), files.size]).toEqual([[], 0]);
  });

  it('deletes nothing that someone uploads again while it looks', async () => {
    const { db, bucket, files, reserve, states } = await setup();
    await reserve('late');
    await cleanUpPhotos(
      db,
      {
        ...bucket,
        async head(key) {
          await reserve('late', MB, 'mine', LATER);
          await bucket.put(filesOf('mine', 'late').thumbnail, new Uint8Array());
          return bucket.head(key);
        },
      },
      LATER,
    );
    expect(states()).toEqual([['late', 'uploading']]);
    expect(files.size).toBe(1);
  });

  it('keeps an upload that ends while it looks', async () => {
    const { db, bucket, files, reserve, states } = await setup();
    await reserve('late');
    const photo = { spaceId: 'mine', photoId: 'late' };
    await cleanUpPhotos(
      db,
      {
        ...bucket,
        async head() {
          for (const key of Object.values(filesOf('mine', 'late'))) {
            await bucket.put(key, new Uint8Array());
          }
          await confirmUpload(db, photo);
          return null; // As it was when R2 was asked.
        },
      },
      LATER,
    );
    expect([states(), files.size]).toEqual([[['late', 'stored']], 2]);
  });

  it('leaves for the next one what is too much for one, and still corrects the counts', async () => {
    const { db, run, bucket, states, usage } = await setup();
    const count = (GONE_BATCHES + 1) * DELETED_AT_ONCE;
    await run(`WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < ${count})
      INSERT INTO photos SELECT 'gone', 'photo ' || n, 1, 'stored', 0, '', 1 FROM numbers`);
    await cleanUpPhotos(db, bucket, LATER);
    expect(states()).toHaveLength(DELETED_AT_ONCE);
    expect(usage().all).toEqual([DELETED_AT_ONCE, 0, 0]);
    await cleanUpPhotos(db, bucket, LATER);
    expect(states()).toEqual([]);
    expect(usage().all).toEqual([0, 0, 0]);
  });

  describe('when the table of spaces looks wrong', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    beforeEach(() => void log.mockClear());
    afterAll(() => log.mockRestore());

    it('deletes nothing if it is empty', async () => {
      const { db, run, bucket, files, store } = await setup();
      await store('a');
      await run('DELETE FROM sync_spaces');
      await cleanUpPhotos(db, bucket, LATER);
      expect(files.size).toBe(2);
      expect(log).toHaveBeenCalledOnce();
      // Nor once somebody creates a space.
      await addSpaces(db, 1);
      await cleanUpPhotos(db, bucket, LATER);
      expect(files.size).toBe(2);
      // One that is gone among several is just gone.
      await addSpaces(db, 2);
      await cleanUpPhotos(db, bucket, LATER);
      expect(files.size).toBe(0);
    });

    /** Creates this many spaces, called `new 0` and so on, unless they exist. */
    const addSpaces = (db: Database, count: number) =>
      db.batch(
        Array.from({ length: count }, (_, index) =>
          db
            .prepare('INSERT OR IGNORE INTO sync_spaces (id, created_at) VALUES (?, 0)')
            .bind(`new ${index}`),
        ),
      );

    /** Rows of this many spaces that are gone. */
    const addGone = (db: Database, count: number, state: string) =>
      db.batch(
        Array.from({ length: count }, (_, index) =>
          db
            .prepare("INSERT INTO photos VALUES (?, 'a', 1, ?, 0, '', 1)")
            .bind(`${state} ${index}`, state),
        ),
      );

    it('deletes no stored photo if many are gone, and the usual few if not', async () => {
      const { db, run, bucket, states } = await setup();
      await addSpaces(db, 2 * MOST_GONE_SPACES);
      await addGone(db, MOST_GONE_SPACES + 1, 'stored');
      await cleanUpPhotos(db, bucket, LATER);
      expect(states()).toHaveLength(MOST_GONE_SPACES + 1);
      expect(log).toHaveBeenCalledOnce();
      await run("DELETE FROM photos WHERE space_id = 'stored 0'");
      await cleanUpPhotos(db, bucket, LATER);
      expect(states()).toEqual([]);
    });

    it('is not stopped by spaces that someone deletes in the middle of an upload', async () => {
      const { db, bucket, files, reserve, states } = await setup();
      await addGone(db, 3 * MOST_GONE_SPACES, 'uploading');
      await reserve('lost');
      await bucket.put(filesOf('uploading 0', 'a').photo, new Uint8Array());
      await cleanUpPhotos(db, bucket, LATER);
      expect([states(), files.size]).toEqual([[], 0]);
      expect(log).not.toHaveBeenCalled();
      // Nor does a table that is wrong stop the rest.
      await addGone(db, MOST_GONE_SPACES + 1, 'stored');
      await addGone(db, 1, 'uploading');
      await reserve('lost');
      await cleanUpPhotos(db, bucket, LATER);
      expect(states()).toHaveLength(MOST_GONE_SPACES + 1);
    });
  });

  it('goes on after a failure, and meanwhile nobody can upload what it is deleting', async () => {
    const r2 = { fails: true };
    const { db, run, bucket, files, reserve, states, usage } = await setup(async () => {
      if (r2.fails) throw new Error('Unavailable');
    });
    await reserve('lost');
    await bucket.put(filesOf('mine', 'lost').photo, new Uint8Array());
    await run('UPDATE photo_usage SET bytes = 0');
    await expect(cleanUpPhotos(db, bucket, LATER)).rejects.toThrow('Unavailable');
    expect(states()).toEqual([['lost', 'deleting']]);
    expect(usage().all).toEqual([MB, 1, 0]); // The counts are corrected all the same.
    expect(await reserve('lost', MB, 'mine', LATER)).toBe('busy');
    expect(await confirmUpload(db, { spaceId: 'mine', photoId: 'lost' })).toBe(false);
    r2.fails = false;
    // Another one may still be at it.
    await cleanUpPhotos(db, bucket, LATER + 1);
    expect(states()).toEqual([['lost', 'deleting']]);
    await cleanUpPhotos(db, bucket, LATER + LOST_AFTER_MS + 1);
    expect([states(), files.size]).toEqual([[], 0]);
    expect(await reserve('lost')).toBe('reserved');
  });

  it('corrects counts that are wrong', async () => {
    const { db, run, store, usage } = await setup();
    await store('a');
    await store('b', 'other');
    await run('UPDATE photo_usage SET bytes = bytes + 7');
    await recount(db);
    expect(usage()).toEqual({ all: [2 * MB, 2, 0], mine: [MB, 1, 0], other: [MB, 1, 0] });
    await run('DELETE FROM photo_usage');
    await recount(db);
    expect(usage()).toEqual({ all: [2 * MB, 0, 0], mine: [MB, 0, 0], other: [MB, 0, 0] });
    await run("DELETE FROM photos WHERE space_id = 'mine'");
    await run("DELETE FROM sync_spaces WHERE id = 'other'");
    await run("DELETE FROM photos WHERE space_id = 'other'");
    await recount(db);
    expect(usage()).toEqual({ all: [0, 0, 0], mine: [0, 0, 0] });
  });
});

describe('deleting the photos of a space', () => {
  it('deletes more than fit in one go, and no others', async () => {
    const { db, run, bucket, files, store, usage, states } = await setup();
    for (let index = 0; index < 1_100; index++) {
      await db
        .prepare("INSERT INTO photos VALUES ('mine', ?, 1, 'stored', 0, '', 1)")
        .bind(`photo ${index}`)
        .all();
      await bucket.put(filesOf('mine', `photo ${index}`).photo, new Uint8Array());
    }
    await store('b', 'other');
    await run("DELETE FROM sync_spaces WHERE id = 'mine'");
    await deletePhotosOf(db, bucket, 'mine');
    expect(files).toEqual(new Set(Object.values(filesOf('other', 'b'))));
    expect(states()).toEqual([['b', 'stored']]);
    // The sum of everyone waits for the cleanup.
    expect(usage()).toEqual({ all: [MB, 1, 0], other: [MB, 1, 0] });
  });

  it('goes on where it stopped, so that it ends however often R2 fails', async () => {
    const r2 = { deletions: 0 };
    const { db, bucket, states } = await setup(async () => {
      if (++r2.deletions % 2 === 0) throw new Error('Unavailable');
    });
    for (let index = 0; index < 250; index++) {
      await db
        .prepare("INSERT INTO photos VALUES ('mine', ?, 1, 'stored', 0, '', 1)")
        .bind(`photo ${index}`)
        .all();
    }
    const left: number[] = [];
    for (let tries = 0; tries < 2; tries++) {
      await expect(deletePhotosOf(db, bucket, 'mine')).rejects.toThrow('Unavailable');
      left.push(states().length);
    }
    expect(left).toEqual([150, 50]);
    await deletePhotosOf(db, bucket, 'mine');
    expect(states()).toEqual([]);
  });

  it('leaves an upload that has not ended to whoever is ending it, or to the cleanup', async () => {
    const { db, run, bucket, reserve, states } = await setup();
    await reserve('late', MB, 'mine', Date.now());
    await run("DELETE FROM sync_spaces WHERE id = 'mine'");
    await deletePhotosOf(db, bucket, 'mine');
    expect(states()).toEqual([['late', 'uploading']]);
    expect(await confirmUpload(db, { spaceId: 'mine', photoId: 'late' })).toBe(false);
    await cleanUpPhotos(db, bucket, Date.now() + LOST_AFTER_MS + 1);
    expect(states()).toEqual([]);
  });
});
