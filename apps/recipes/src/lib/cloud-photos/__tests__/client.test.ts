import { createPhotoClient, DOWNLOAD_LIMIT_MS } from '../client';

const TOKEN = 'secret-token';
const ID = '3f2b8a10-1111-4111-8111-111111111111';
/** The start of a JPEG of 2 x 1. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 1, 0, 2, 1, 1, 0x11, 0]);
const FULL = { photoId: ID, size: 'full' } as const;
const { signal } = new AbortController();

function clientWith(answer: () => Response | Promise<Response>) {
  const fetcher = jest.fn<Promise<Response>, Parameters<typeof fetch>>(async () => answer());
  return { ...createPhotoClient({ baseUrl: 'https://api.test', fetcher }), fetcher };
}
const refusal = (status: number, body?: unknown) => () =>
  new Response(body === undefined ? 'no' : JSON.stringify(body), { status });

it('asks for each file with the token only in the header', async () => {
  const { download, fetcher } = clientWith(() => new Response(JPEG));
  expect(await download(TOKEN, FULL, signal)).toEqual({ bytes: JPEG });
  await download(TOKEN, { photoId: ID, size: 'thumbnail' }, signal);
  expect(fetcher.mock.calls.map(([address]) => address)).toEqual([
    `https://api.test/photos/${ID}`,
    `https://api.test/photos/${ID}/thumbnail`,
  ]);
  for (const [address, init] of fetcher.mock.calls) {
    expect(String(address)).not.toContain(TOKEN);
    expect(init?.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
  }
});

it.each([
  ['not_there', 404, { error: 'photo_not_found' }],
  ['old_server', 404, undefined],
  ['old_server', 404, { error: 'other' }],
  ['revoked', 401, { error: 'invalid_token' }],
  ['unavailable', 401, undefined],
  ['daily_limit', 429, { error: 'daily_limit' }],
  ['daily_limit', 429, { error: 'shared_daily_limit' }],
  ['unavailable', 429, undefined],
  ['unavailable', 500, { error: 'photo_not_found' }],
])('says %s after %d %j', async (error, status, body) => {
  expect(await clientWith(refusal(status, body)).download(TOKEN, FULL, signal)).toEqual({ error });
});

it('gives nothing that came by halves, or that is not a picture', async () => {
  const answers: [string, () => Response][] = [
    ['cut', () => new Response(JPEG, { headers: { 'Content-Length': '999' } })],
    [
      'cut',
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(JPEG);
              controller.error(new Error('The network was lost'));
            },
          }),
        ),
    ],
    ['not_a_photo', () => new Response('<html>')],
    ['not_a_photo', () => new Response(null)],
  ];
  for (const [error, answer] of answers) {
    expect(await clientWith(answer).download(TOKEN, FULL, signal)).toEqual({ error });
  }
  const length = String(JPEG.length);
  const whole = clientWith(() => new Response(JPEG, { headers: { 'Content-Length': length } }));
  expect(await whole.download(TOKEN, FULL, signal)).toEqual({ bytes: JPEG });
});

it('says that there is no network, without the error', async () => {
  const { download } = clientWith(() => Promise.reject(new Error(TOKEN)));
  expect(await download(TOKEN, FULL, signal)).toEqual({ error: 'offline' });
});

it('gives up after a while, or as soon as nobody waits, and stops the request', async () => {
  jest.useFakeTimers();
  const signals: (AbortSignal | null | undefined)[] = [];
  const never = jest.fn<Promise<Response>, Parameters<typeof fetch>>((_address, init) => {
    signals.push(init?.signal);
    return new Promise((_resolve, reject) =>
      init?.signal?.addEventListener('abort', () => reject(new Error('Aborted'))),
    );
  });
  const { download } = createPhotoClient({ baseUrl: 'https://api.test', fetcher: never });
  const late = download(TOKEN, FULL, signal);
  await jest.advanceTimersByTimeAsync(DOWNLOAD_LIMIT_MS.full);
  expect(await late).toEqual({ error: 'cut' });
  const leaving = new AbortController();
  const left = download(TOKEN, FULL, leaving.signal);
  leaving.abort();
  expect(await left).toHaveProperty('error');
  expect(signals.map((one) => one?.aborted)).toEqual([true, true]);
  jest.useRealTimers();
});

it('sends the thumbnail and then the photo, with the token only in the header', async () => {
  const { upload, fetcher } = clientWith(() => new Response(null, { status: 204 }));
  const files = { thumbnail: new Uint8Array([1, 2]), full: new Uint8Array([3, 4, 5]) };
  expect(await upload(TOKEN, ID, files, signal)).toBe('stored');
  const [address, init] = fetcher.mock.calls[0] ?? [];
  expect(address).toBe(`https://api.test/photos/${ID}?thumbnail=2`);
  expect(init).toMatchObject({ method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}` } });
  expect(init?.body).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
});

it.each([
  ['revoked', 401],
  ['refused', 400],
  ['refused', 409],
  ['refused', 413],
  ['refused', 415],
  ['daily_limit', 429],
  ['unavailable', 200],
  ['unavailable', 403],
  ['unavailable', 404],
  ['unavailable', 411],
  ['unavailable', 500],
  ['unavailable', 503],
  ['full', 507],
])('knows %s by the status %i alone, whatever comes with it', async (answer, status) => {
  const { upload } = clientWith(() => new Response('cut', { status }));
  const files = { thumbnail: JPEG, full: JPEG };
  expect(await upload(TOKEN, ID, files, signal)).toBe(answer);
});

it('tells nothing of an upload without an answer', async () => {
  const { upload } = clientWith(() => Promise.reject(new Error(TOKEN)));
  expect(await upload(TOKEN, ID, { thumbnail: JPEG, full: JPEG }, signal)).toBe('unavailable');
});
