import { request } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { hashSecret, newToken } from '../sync/secrets';
import { createTestServer } from '../sync/test-server';
import {
  COUNTED_AT_LEAST,
  DAILY_UPLOADS,
  LOST_AFTER_MS,
  MAX_PHOTO,
  MAX_SPACE,
  MAX_THUMBNAIL,
  MAX_TOTAL,
} from './limits';

/** Photos with the Worker as it is deployed, its database and its bucket, in Cloudflare's runtime. */

const { server, worker, start } = createTestServer({}, '../index.ts');
vi.setConfig({ testTimeout: 30_000 });
let url: URL;
beforeAll(async () => {
  url = await start();
}, 60_000);
afterAll(() => server.close());

const run = async (query: string, ...values: unknown[]) => {
  const { DB } = await worker.getEnv();
  return (
    await DB.prepare(query)
      .bind(...values)
      .all()
  ).results;
};
const bucket = async () => (await worker.getEnv()).PHOTOS;
const keys = async (): Promise<string[]> =>
  (await (await bucket()).list()).objects.map(({ key }: { key: string }) => key);
const photoRows = () => run('SELECT photo_id, bytes, state FROM photos ORDER BY photo_id');
const bytesOf = async (owner: string) =>
  (await run('SELECT bytes FROM photo_usage WHERE owner = ?', owner))[0]?.bytes;

beforeEach(async () => {
  for (const table of ['photos', 'photo_usage', 'sync_spaces']) await run(`DELETE FROM ${table}`);
  const stored = await keys();
  if (stored.length > 0) await (await bucket()).delete(stored);
});

/** A file that starts like a JPEG and is different for each `seed`. */
function jpeg(bytes: number, seed = 1): Uint8Array<ArrayBuffer> {
  const file = Uint8Array.from({ length: bytes }, (_, index) => (index * 31 + seed) % 251);
  file.set([0xff, 0xd8, 0xff]);
  return file;
}
const text = (words: string) => new TextEncoder().encode(words.padEnd(1_000));

async function newSpace() {
  const [spaceId, token] = [crypto.randomUUID(), newToken()];
  await run('INSERT INTO sync_spaces (id, created_at) VALUES (?, 0)', spaceId);
  await run(
    'INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at) VALUES (?, ?, ?, ?, 0)',
    crypto.randomUUID(),
    spaceId,
    'device',
    await hashSecret(token),
  );
  const headers = { Authorization: `Bearer ${token}` };
  return {
    spaceId,
    token,
    upload: (id: string, photo = jpeg(300_000), thumbnail = jpeg(50_000, 2)) =>
      fetch(new URL(`/photos/${id}?thumbnail=${thumbnail.length}`, url), {
        method: 'PUT',
        headers,
        body: new Blob([thumbnail, photo]),
      }),
    download: (path: string, init: RequestInit = {}) =>
      fetch(new URL(`/photos/${path}`, url), { headers, ...init }),
    deleteSpace: () => fetch(new URL('/sync/space', url), { method: 'DELETE', headers }),
  };
}

const answerOf = async (response: Response) => [
  response.status,
  JSON.parse((await response.text()) || '{}').error,
];
const bytesIn = async (response: Response) => new Uint8Array(await response.arrayBuffer());

/** Starts an upload of which only a part is sent, and says how to end it. */
function openUpload(token: string, id: string, declared: number, thumbnailBytes: number) {
  const outgoing = request(new URL(`/photos/${id}?thumbnail=${thumbnailBytes}`, url), {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Length': declared },
  });
  const status = new Promise<number | undefined>((resolve) => {
    outgoing.on('response', (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    outgoing.on('error', () => resolve(undefined));
  });
  return { outgoing, status };
}

it('gives back both files as they were, and never as anything but a picture', async () => {
  const { spaceId, upload, download } = await newSpace();
  const id = crypto.randomUUID();
  const [photo, thumbnail] = [jpeg(MAX_PHOTO), jpeg(MAX_THUMBNAIL, 2)];
  expect((await upload(id, photo, thumbnail)).status).toBe(204);
  expect(await keys()).toEqual([`${spaceId}/${id}`, `${spaceId}/${id}.thumb`]);
  expect(await photoRows()).toEqual([
    { photo_id: id, bytes: MAX_PHOTO + MAX_THUMBNAIL, state: 'stored' },
  ]);

  for (const [path, file] of [
    [id, photo],
    [id.toUpperCase(), photo],
    [`${id}/thumbnail`, thumbnail],
  ] as const) {
    const response = await download(path);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      'content-type': 'image/jpeg',
      'content-length': String(file.length),
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, max-age=31536000, immutable',
      vary: 'Authorization, Origin',
    });
    expect(Buffer.compare(await bytesIn(response), file)).toBe(0);
  }
});

it('replies the same to a repeated upload, and keeps the first photo', async () => {
  const { upload, download } = await newSpace();
  const id = crypto.randomUUID();
  await upload(id);
  expect((await upload(id, jpeg(400_000, 9))).status).toBe(204);
  expect((await bytesIn(await download(id))).length).toBe(300_000);
  expect(await bytesOf('all')).toBe(350_000);
});

it('stores one photo when the same upload comes many times at once', async () => {
  const { spaceId, upload, download } = await newSpace();
  const id = crypto.randomUUID();
  const answers = await Promise.all(Array.from({ length: 8 }, () => upload(id)));
  expect(answers.map(({ status }) => status)).toContain(204);
  expect((await upload(id)).status).toBe(204);
  expect(await bytesOf(spaceId)).toBe(350_000);
  expect(Buffer.compare(await bytesIn(await download(id)), jpeg(300_000))).toBe(0);
});

describe('whose photo it is', () => {
  it('is only of its space', async () => {
    const [mine, other] = [await newSpace(), await newSpace()];
    const id = crypto.randomUUID();
    await mine.upload(id);
    for (const path of [id, `${id}/thumbnail`]) {
      const response = await other.download(path);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await answerOf(response)).toEqual([404, 'photo_not_found']);
    }
    // The same id in another space is another photo.
    expect((await other.upload(id, jpeg(200_000, 7))).status).toBe(204);
    expect((await bytesIn(await mine.download(id))).length).toBe(300_000);
    expect((await bytesIn(await other.download(id))).length).toBe(200_000);
  });

  it('needs the token of a device that is still in the space', async () => {
    const { spaceId, token, upload, download } = await newSpace();
    const id = crypto.randomUUID();
    await upload(id);
    for (const Authorization of ['', `Bearer ${newToken()}`, token]) {
      const answer = await download(id, { headers: { Authorization } });
      expect(await answerOf(answer)).toEqual([401, 'invalid_token']);
    }
    expect(await answerOf(await download(`${id}?token=${token}`, { headers: {} }))).toEqual([
      401,
      'invalid_token',
    ]);
    await run('DELETE FROM sync_devices WHERE space_id = ?', spaceId);
    expect(await answerOf(await download(id))).toEqual([401, 'invalid_token']);
    expect(await answerOf(await upload(crypto.randomUUID()))).toEqual([401, 'invalid_token']);
    expect(await photoRows()).toHaveLength(1);
  });

  it('can only be asked by a UUID', async () => {
    const { upload, download } = await newSpace();
    for (const id of ['x', '..%2Fother', `${crypto.randomUUID()}.thumb`]) {
      expect(await answerOf(await download(id))).toEqual([400, 'invalid_photo_id']);
      expect(await answerOf(await upload(id))).toEqual([400, 'invalid_photo_id']);
    }
  });
});

describe('what it takes', () => {
  it.each([
    ['a page', text('<html><script>alert(1)</script>'), jpeg(1_000)],
    ['a drawing', text('<svg xmlns="http://www.w3.org/2000/svg">'), jpeg(1_000)],
    ['a page as thumbnail', jpeg(1_000), text('<html>')],
    ['a PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), jpeg(1_000)],
    ['a photo of two bytes', jpeg(3).slice(0, 2), jpeg(1_000)],
  ])('is not %s, and stores nothing of it', async (_what, photo, thumbnail) => {
    const { upload } = await newSpace();
    expect(await answerOf(await upload(crypto.randomUUID(), photo, thumbnail))).toEqual([
      415,
      'not_a_photo',
    ]);
    expect([await keys(), await photoRows()]).toEqual([[], []]);
  });

  it('has a size limit, for each file', async () => {
    const { upload } = await newSpace();
    for (const [photo, thumbnail] of [
      [MAX_PHOTO + 1, 1_000],
      [1_000, MAX_THUMBNAIL + 1],
    ] as const) {
      const answer = await upload(crypto.randomUUID(), jpeg(photo), jpeg(thumbnail));
      expect(await answerOf(answer)).toEqual([413, 'photo_too_large']);
    }
  });

  it('must say how long it is, and how much is thumbnail', async () => {
    const { token } = await newSpace();
    const put = (query: string, body: BodyInit) =>
      fetch(new URL(`/photos/${crypto.randomUUID()}${query}`, url), {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}` },
        body,
        ...(body instanceof ReadableStream && { duplex: 'half' }),
      }).then(answerOf);
    const file = new Blob([jpeg(2_000)]);
    expect(await put('?thumbnail=1000', file.stream())).toEqual([411, 'length_required']);
    for (const query of ['', '?thumbnail=', '?thumbnail=2000', '?thumbnail=-1', '?thumbnail=1e2'])
      expect(await put(query, file)).toEqual([400, 'invalid_thumbnail']);
    expect(await put('?thumbnail=0', file)).toEqual([415, 'not_a_photo']);
  });
});

describe('limits', () => {
  it.each([
    ['photos_full', 'all', MAX_TOTAL],
    ['space_photos_full', 'space', MAX_SPACE],
  ])('no more photos get in than fit, also all at once: %s', async (error, owner, limit) => {
    const { spaceId, upload, download } = await newSpace();
    const first = crypto.randomUUID();
    await upload(first);
    const name = owner === 'all' ? owner : spaceId;
    const free = 3 * COUNTED_AT_LEAST + 1;
    await run('UPDATE photo_usage SET bytes = ? WHERE owner = ?', limit - free, name);
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        upload(crypto.randomUUID(), jpeg(1_000), jpeg(100)).then(answerOf),
      ),
    );
    expect(answers.filter(([status]) => status === 204)).toHaveLength(3);
    expect(answers.filter(([status]) => status !== 204)).toEqual(Array(17).fill([507, error]));
    expect(await bytesOf(name)).toBe(limit - 1);
    expect(await keys()).toHaveLength(8);
    // What is there can still be seen, and a repeated upload is no problem.
    expect((await download(first)).status).toBe(200);
    expect((await upload(first)).status).toBe(204);
  });

  it('stops at the uploads of the day, also all at once', async () => {
    const { spaceId, upload } = await newSpace();
    await upload(crypto.randomUUID());
    await run(
      'UPDATE photo_usage SET uploads = ? WHERE owner = ?',
      DAILY_UPLOADS.space - 2,
      spaceId,
    );
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => upload(crypto.randomUUID()).then(answerOf)),
    );
    expect(answers.filter(([status]) => status === 204)).toHaveLength(2);
    expect(answers.filter(([status]) => status !== 204)).toEqual(
      Array(8).fill([429, 'daily_limit']),
    );
  });
});

it('says why it takes no photo, also a large one, and never just hangs up', async () => {
  const { upload } = await newSpace();
  const [photo, thumbnail] = [jpeg(MAX_PHOTO), jpeg(50_000, 2)];
  const id = crypto.randomUUID();
  await upload(id, photo, thumbnail);
  const many = (send: () => Promise<Response>) =>
    Promise.all(Array.from({ length: 10 }, () => send().then(answerOf)));
  expect(await many(() => upload(id, photo, thumbnail))).toEqual(Array(10).fill([204, undefined]));
  expect(await many(() => upload(crypto.randomUUID(), photo, text('No')))).toEqual(
    Array(10).fill([415, 'not_a_photo']),
  );
  await run("UPDATE photo_usage SET uploads = ? WHERE owner = 'all'", DAILY_UPLOADS.all);
  expect(await many(() => upload(crypto.randomUUID(), photo, thumbnail))).toEqual(
    Array(10).fill([429, 'shared_daily_limit']),
  );
});

describe('an upload that stops halfway', () => {
  it('stores no photo, counts once, and can be repeated', async () => {
    const { spaceId, token, upload, download } = await newSpace();
    const id = crypto.randomUUID();
    const [photo, thumbnail] = [jpeg(300_000), jpeg(50_000, 2)];
    const { outgoing, status } = openUpload(token, id, 350_000, thumbnail.length);
    outgoing.write(thumbnail);
    outgoing.write(photo.subarray(0, 150_000));
    await vi.waitFor(async () => expect(await keys()).toHaveLength(1), 10_000);
    outgoing.destroy();
    expect(await status).toBeUndefined();
    expect(await answerOf(await download(id))).toEqual([404, 'photo_not_found']);
    expect(await keys()).toEqual([`${spaceId}/${id}.thumb`]);
    expect(await photoRows()).toEqual([{ photo_id: id, bytes: 350_000, state: 'uploading' }]);

    expect((await upload(id, photo, thumbnail)).status).toBe(204);
    expect(Buffer.compare(await bytesIn(await download(id)), photo)).toBe(0);
    expect(await bytesOf('all')).toBe(350_000);
  });

  it('is forgotten later by the cleanup, as the runtime starts it', async () => {
    const { spaceId, upload } = await newSpace();
    const [kept, lost] = [crypto.randomUUID(), crypto.randomUUID()];
    await upload(kept);
    await run(
      "INSERT INTO photos VALUES (?, ?, 350000, 'uploading', ?, '', 1)",
      spaceId,
      lost,
      Date.now() - LOST_AFTER_MS - 1,
    );
    await (await bucket()).put(`${spaceId}/${lost}.thumb`, 'x');
    const { outcome } = await worker.scheduled({ cron: '17 */6 * * *' });
    expect(outcome).toBe('ok');
    expect(await keys()).toEqual([`${spaceId}/${kept}`, `${spaceId}/${kept}.thumb`]);
    expect(await photoRows()).toMatchObject([{ photo_id: kept }]);
    expect(await bytesOf('all')).toBe(350_000);
  });
});

it('takes again a photo that R2 no longer has, once someone misses it', async () => {
  const { spaceId, upload, download } = await newSpace();
  const id = crypto.randomUUID();
  await upload(id);
  await (await bucket()).delete(`${spaceId}/${id}`);
  expect(await answerOf(await download(id))).toEqual([404, 'photo_not_found']);
  expect((await upload(id)).status).toBe(204);
  expect((await download(id)).status).toBe(200);
  expect(await bytesOf('all')).toBe(350_000);
});

describe('deleting the space', () => {
  it('deletes its photos and no others', async () => {
    const [mine, other] = [await newSpace(), await newSpace()];
    const id = crypto.randomUUID();
    for (const space of [mine, other]) {
      await space.upload(id);
      await space.upload(crypto.randomUUID());
    }
    expect((await mine.deleteSpace()).status).toBe(204);
    expect((await keys()).filter((key) => key.startsWith(mine.spaceId))).toEqual([]);
    expect(await keys()).toHaveLength(4);
    // Too high until the cleanup, which is the safe side.
    expect(await bytesOf('all')).toBe(1_400_000);
    expect(await bytesOf(mine.spaceId)).toBeUndefined();
    await worker.scheduled({ cron: '17 */6 * * *' });
    expect(await bytesOf('all')).toBe(700_000);
    expect(await answerOf(await mine.download(id))).toEqual([401, 'invalid_token']);
    expect((await other.download(id)).status).toBe(200);
  });

  it('leaves nothing of an upload that ends after it', async () => {
    const { token, spaceId, deleteSpace } = await newSpace();
    const [photo, thumbnail] = [jpeg(300_000), jpeg(50_000, 2)];
    const { outgoing, status } = openUpload(token, crypto.randomUUID(), 350_000, thumbnail.length);
    outgoing.write(thumbnail);
    outgoing.write(photo.subarray(0, 150_000));
    await vi.waitFor(async () => expect(await keys()).toHaveLength(1), 10_000);
    expect((await deleteSpace()).status).toBe(204);
    outgoing.end(photo.subarray(150_000));
    expect(await status).toBe(503);
    expect(await keys()).toEqual([]);
    expect(await run('SELECT state FROM photos WHERE space_id = ?', spaceId)).toEqual([
      { state: 'uploading' },
    ]);
  });
});
