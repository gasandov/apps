import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hashSecret } from '../sync/secrets';
import { createTestDatabase } from '../sync/test-database';
import { type Bucket, filesOf } from './bucket';
import { cleanUpPhotos } from './cleanup';
import { DOWNLOADS_PER_COUNT, LOST_AFTER_MS } from './limits';
import { createPhotoRoutes } from './routes';
import { createTestBucket } from './test-bucket';

/** What needs R2 to answer late, or to fail. The rest is in photos.test.ts. */

const SPACE = '00000000-0000-4000-8000-000000000001';
const PHOTO = '00000000-0000-4000-8000-000000000002';
const TOKEN = 'a'.repeat(64);
const FILES = filesOf(SPACE, PHOTO);
const JPEG = [0xff, 0xd8, 0xff];

beforeEach(() => {
  // It only exists on Cloudflare. Here every body has the length that it says.
  vi.stubGlobal(
    'FixedLengthStream',
    class extends TransformStream {
      constructor() {
        super();
      }
    },
  );
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function setup(change: (bucket: Bucket) => Partial<Bucket> = () => ({})) {
  const { db, rows } = createTestDatabase();
  const { bucket, files } = createTestBucket();
  await db.batch([
    db.prepare('INSERT INTO sync_spaces (id, created_at) VALUES (?, 0)').bind(SPACE),
    db
      .prepare(
        "INSERT INTO sync_devices (id, space_id, token_hash, created_at) VALUES ('one', ?, ?, 0)",
      )
      .bind(SPACE, await hashSecret(TOKEN)),
  ]);
  const PHOTOS = { ...bucket, ...change(bucket) };
  const work: Promise<unknown>[] = [];
  const ask = (init: RequestInit = {}, query = '') =>
    createPhotoRoutes().request(
      `/${PHOTO}${query}`,
      { ...init, headers: { ...init.headers, Authorization: `Bearer ${TOKEN}` } },
      { DB: db, PHOTOS },
      {
        waitUntil: (promise: Promise<unknown>) => void work.push(promise),
        passThroughOnException: () => {},
        props: {},
      },
    );
  return {
    db,
    rows,
    bucket,
    files,
    download: () => ask(),
    upload: () =>
      ask(
        {
          method: 'PUT',
          body: Uint8Array.from([...JPEG, ...JPEG, 1]),
          headers: { 'Content-Length': '7' },
        },
        '?thumbnail=3',
      ),
    /** Waits for what goes on after the answers. */
    settle: () => Promise.all(work),
    states: () => rows('SELECT state FROM photos').map(({ state }) => state),
  };
}

it('keeps a photo that someone asked for while it was being uploaded', async () => {
  const reads = { started: () => {}, end: () => {} };
  const started = new Promise<void>((resolve) => (reads.started = resolve));
  const ended = new Promise<void>((resolve) => (reads.end = resolve));
  const uploads = { reserved: () => {}, goOn: () => {} };
  const reserved = new Promise<void>((resolve) => (uploads.reserved = resolve));
  const goOn = new Promise<void>((resolve) => (uploads.goOn = resolve));
  const { db, bucket, files, download, upload, states } = await setup(({ put }) => ({
    async get() {
      reads.started();
      await ended;
      return null; // As it was when R2 was asked.
    },
    async put(key, value) {
      uploads.reserved();
      await goOn;
      return put(key, value);
    },
  }));
  const uploading = upload();
  await reserved;
  const downloading = download();
  await started;
  uploads.goOn();
  expect((await uploading).status).toBe(204);
  reads.end();
  expect((await downloading).status).toBe(404);
  expect(states()).toEqual(['stored']);
  await cleanUpPhotos(db, bucket, Date.now() + LOST_AFTER_MS + 1);
  expect(states()).toEqual(['stored']);
  expect(files).toEqual(new Set(Object.values(FILES)));
});

it.each(['photo', 'thumbnail'] as const)('says no if only the %s fails', async (file) => {
  const { upload, download, states } = await setup(({ put }) => ({
    async put(key, value) {
      if (key === FILES[file]) throw new Error('Unavailable');
      return put(key, value);
    },
  }));
  const response = await upload();
  expect([response.status, await response.json()]).toEqual([503, { error: 'not_stored' }]);
  expect(states()).toEqual(['uploading']);
  expect((await download()).status).toBe(404);
});

it('counts the downloads', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const { rows, download, settle } = await setup();
  await download();
  await settle();
  expect(rows('SELECT downloads FROM photo_usage')).toEqual([
    { downloads: DOWNLOADS_PER_COUNT },
    { downloads: DOWNLOADS_PER_COUNT },
  ]);
});
