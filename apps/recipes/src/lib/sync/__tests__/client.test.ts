import { ERROR_BODY_MS } from '../../api-call';
import { createSyncClient, SYNC_LIMIT_MS } from '../client';

const DEVICE = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const CODE = '7K2M9QXR7K2M9QXR7K2M9QXR7K2M';
const SHOWN = '7K2M-9QXR-7K2M-9QXR-7K2M-9QXR-7K2M';
const TOKEN = 'a'.repeat(64);

type Options = Readonly<{
  getDeviceId?: () => string;
  getTurnstileToken?: () => Promise<string>;
}>;

function setUp(respond: () => Response | Promise<Response>, options: Options = {}) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const client = createSyncClient({
    baseUrl: 'https://api.test',
    getDeviceId: () => DEVICE,
    getTurnstileToken: async () => 'person',
    fetcher: async (input, init) => {
      calls.push({ url: String(input), init });
      return respond();
    },
    ...options,
  });
  return { client, calls };
}

const reply = (status: number, body: unknown) => () => Response.json(body, { status });
const cut = () => Promise.reject(new TypeError(`Failed: ${TOKEN}`));

it('creates a space as a guest', async () => {
  const { client, calls } = setUp(reply(201, { code: SHOWN, token: TOKEN }));
  expect(await client.createSpace()).toEqual({ code: CODE, token: TOKEN });
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    url: 'https://api.test/sync/spaces',
    init: { method: 'POST', headers: { 'X-Device-Id': DEVICE, 'X-Turnstile-Token': 'person' } },
  });
});

it('joins with a code as people type it', async () => {
  const { client, calls } = setUp(reply(201, { token: TOKEN }));
  const typed = ` ${SHOWN.toLowerCase().replaceAll('-', ' ')}\n`;
  expect(await client.joinSpace(typed)).toEqual({ code: CODE, token: TOKEN });
  expect(calls[0]?.url).toBe('https://api.test/sync/devices');
  expect(calls[0]?.init?.body).toBe(JSON.stringify({ code: CODE }));
});

it('refuses what cannot be a code without a bot check or a request', async () => {
  const getTurnstileToken = jest.fn(async () => 'person');
  const { client, calls } = setUp(reply(201, { token: TOKEN }), { getTurnstileToken });
  expect(await client.joinSpace(CODE.slice(1))).toEqual({ error: 'invalid_code' });
  expect(getTurnstileToken).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

it('replaces the code, disconnects and deletes the space with the token', async () => {
  const replacing = setUp(reply(200, { code: SHOWN }));
  expect(await replacing.client.replaceCode(TOKEN)).toEqual({ code: CODE });
  const leaving = setUp(() => new Response(null, { status: 204 }));
  expect(await leaving.client.disconnect(TOKEN)).toEqual({ done: true });
  expect(await leaving.client.deleteSpace(TOKEN)).toEqual({ done: true });
  expect([...replacing.calls, ...leaving.calls]).toMatchObject([
    { url: 'https://api.test/sync/code', init: { method: 'POST' } },
    { url: 'https://api.test/sync/device', init: { method: 'DELETE' } },
    { url: 'https://api.test/sync/space', init: { method: 'DELETE' } },
  ]);
  for (const { init } of [...replacing.calls, ...leaving.calls]) {
    expect(init?.headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
  }
});

it('says that Google was taken away with the code, only if it was', async () => {
  const ask = (googleRemoved: unknown) =>
    setUp(reply(200, { code: SHOWN, googleRemoved })).client.replaceCode(TOKEN);
  expect(await ask(true)).toEqual({ code: CODE, googleRemoved: true });
  expect(await ask(false)).toEqual({ code: CODE });
  expect(await ask('yes')).toEqual({ code: CODE });
});

it.each([
  [400, 'invalid_code', 'invalid_code'],
  [400, 'invalid_device_id', 'unavailable'],
  [401, 'invalid_token', 'revoked'],
  [401, 'other', 'unavailable'],
  [403, 'bot_check_failed', 'bot_check'],
  [404, 'code_not_found', 'code_not_found'],
  [404, undefined, 'unavailable'],
  [429, 'daily_limit', 'daily_limit'],
  [429, undefined, 'unavailable'],
  [503, 'counter_unavailable', 'unavailable'],
])('turns %i %s into %s', async (status, error, kind) => {
  const { client } = setUp(reply(status, { error }));
  expect(await client.createSpace()).toEqual({ error: kind });
  expect(await client.joinSpace(CODE)).toEqual({ error: kind });
  expect(await client.replaceCode(TOKEN)).toEqual({ error: kind });
  expect(await client.disconnect(TOKEN)).toEqual({ error: kind });
  expect(await client.deleteSpace(TOKEN)).toEqual({ error: kind });
});

it('says when there is no network, no bot check or no device ID', async () => {
  const offline = setUp(cut).client;
  expect(await offline.createSpace()).toEqual({ error: 'offline' });
  expect(await offline.replaceCode(TOKEN)).toEqual({ error: 'offline' });
  const robot = setUp(cut, { getTurnstileToken: () => Promise.reject(new Error('closed')) });
  expect(await robot.client.joinSpace(CODE)).toEqual({ error: 'bot_check' });
  const getDeviceId = () => {
    throw new Error('Storage is blocked');
  };
  const nobody = setUp(cut, { getDeviceId });
  expect(await nobody.client.createSpace()).toEqual({ error: 'storage' });
  expect(await nobody.client.joinSpace(CODE)).toEqual({ error: 'storage' });
  expect([...robot.calls, ...nobody.calls]).toEqual([]);
});

it.each([
  ['nothing', {}],
  ['a code that is not one', { code: 'nope', token: TOKEN }],
  ['no token', { code: SHOWN, token: '' }],
])('does not trust an answer with %s', async (_case, body) => {
  expect(await setUp(reply(201, body)).client.createSpace()).toEqual({ error: 'unavailable' });
});

it('gives up on an answer that never comes', async () => {
  jest.useFakeTimers();
  const { client, calls } = setUp(() => new Promise(() => undefined));
  const answer = client.replaceCode(TOKEN);
  await jest.advanceTimersByTimeAsync(SYNC_LIMIT_MS);
  jest.useRealTimers();
  expect(await answer).toEqual({ error: 'unavailable' });
  expect(calls[0]?.init?.signal?.aborted).toBe(true);
});

it('does not wait long for the body of an error', async () => {
  jest.useFakeTimers();
  const response = new Response('', { status: 500 });
  jest.spyOn(response, 'json').mockReturnValue(new Promise(() => undefined));
  const onEnd = jest.fn();
  void setUp(() => response)
    .client.replaceCode(TOKEN)
    .then(onEnd);
  await jest.advanceTimersByTimeAsync(ERROR_BODY_MS);
  jest.useRealTimers();
  expect(onEnd).toHaveBeenCalledWith({ error: 'unavailable' });
});

describe('getTicket', () => {
  const { signal } = new AbortController();
  const TICKET = 'b'.repeat(64);

  it('gives the ticket and the time of the server', async () => {
    const { client, calls } = setUp(reply(201, { ticket: TICKET, serverTime: 5, other: 1 }));
    expect(await client.getTicket(TOKEN, signal)).toEqual({ ticket: TICKET, serverTime: 5 });
    expect(calls[0]).toMatchObject({
      url: 'https://api.test/sync/ticket',
      init: { method: 'POST', signal, headers: { Authorization: `Bearer ${TOKEN}` } },
    });
  });

  it.each([true, false])(
    'sends the code, and says whether it is current: %s',
    async (isCurrent) => {
      const code = 'A'.repeat(28);
      const answer = { ticket: TICKET, serverTime: 5, codeIsCurrent: isCurrent };
      const { client, calls } = setUp(reply(201, answer));
      expect(await client.getTicket(TOKEN, signal, code)).toEqual(answer);
      expect(calls[0]).toMatchObject({
        url: 'https://api.test/sync/ticket',
        init: {
          headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        },
      });
    },
  );

  it('takes an answer that says nothing of the code, or something else', async () => {
    for (const other of [{}, { codeIsCurrent: 'no' }]) {
      const { client } = setUp(reply(201, { ticket: TICKET, serverTime: 5, ...other }));
      const answer = await client.getTicket(TOKEN, signal, 'A'.repeat(28));
      expect(answer).toEqual({ ticket: TICKET, serverTime: 5 });
    }
  });

  it('says when the space was created, if that can be true', async () => {
    const serverTime = 1_800_000_000_000;
    const ask = async (spaceCreatedAt: unknown) => {
      const { client } = setUp(reply(201, { ticket: TICKET, serverTime, spaceCreatedAt }));
      return client.getTicket(TOKEN, signal);
    };
    // Two servers' clocks differ a little, and a new space asks for its first ticket at once.
    for (const good of [serverTime - 1, serverTime + 1_000]) {
      expect(await ask(good)).toEqual({ ticket: TICKET, serverTime, spaceCreatedAt: good });
    }
    for (const strange of [undefined, null, '5', 0, -1, serverTime + 3_600_000]) {
      expect(await ask(strange)).toEqual({ ticket: TICKET, serverTime });
    }
  });

  it('says what it knows of Google, and when another device moved, if that can be true', async () => {
    const serverTime = 1_800_000_000_000;
    const ask = async (fields: object) =>
      setUp(reply(201, { ticket: TICKET, serverTime, ...fields })).client.getTicket(TOKEN, signal);
    for (const google of ['none', 'this_device', 'other_device']) {
      expect(await ask({ google })).toEqual({ ticket: TICKET, serverTime, google });
    }
    const spaceMovedAt = serverTime - 1;
    expect(await ask({ spaceMovedAt })).toEqual({ ticket: TICKET, serverTime, spaceMovedAt });
    for (const strange of [{ google: 'maybe' }, { spaceMovedAt: '5' }, { spaceMovedAt: -1 }]) {
      expect(await ask(strange)).toEqual({ ticket: TICKET, serverTime });
    }
  });

  it('says when the device was removed or has no more today', async () => {
    const removed = setUp(reply(401, { error: 'invalid_token' })).client;
    expect(await removed.getTicket(TOKEN, signal)).toEqual({ error: 'revoked' });
    const limited = setUp(reply(429, { error: 'daily_limit' })).client;
    expect(await limited.getTicket(TOKEN, signal)).toEqual({ error: 'daily_limit' });
  });

  it.each([
    ['no network', cut],
    ['a 401 of something else', reply(401, {})],
    ['a 429 of something else', () => new Response('Slow down', { status: 429 })],
    ['a failure', reply(500, { ticket: TICKET })],
    ['a time that is not a number', reply(201, { ticket: TICKET, serverTime: '5' })],
    ['no ticket', reply(201, { serverTime: 5 })],
  ])('rejects after %s, without secrets in the error', async (_case, respond) => {
    const failure: unknown = await setUp(respond)
      .client.getTicket(TOKEN, signal)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    const { message, stack, cause } = failure instanceof Error ? failure : new Error(TOKEN);
    expect(cause).toBeUndefined();
    expect(`${message} ${stack}`).not.toMatch(new RegExp(`${TOKEN}|${TICKET}|api\\.test`));
  });

  it('ends when nobody waits any more', async () => {
    const controller = new AbortController();
    const client = createSyncClient({
      baseUrl: 'https://api.test',
      getDeviceId: () => DEVICE,
      getTurnstileToken: async () => 'person',
      fetcher: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
        }),
    });
    const answer = client.getTicket(TOKEN, controller.signal);
    controller.abort();
    await expect(answer).rejects.toThrow('No ticket: offline');
  });
});

describe('Google', () => {
  const PROOF = { grant: 'b'.repeat(64), verifier: 'c'.repeat(64) };

  it('enters and creates as a guest, with what shows who it is only in the body', async () => {
    const { client, calls } = setUp(reply(201, { code: SHOWN, token: TOKEN }));
    expect(await client.enterWithGoogle(PROOF)).toEqual({ token: TOKEN });
    expect(await client.createWithGoogle(PROOF)).toEqual({ code: CODE, token: TOKEN });
    expect(calls.map(({ url }) => url)).toEqual([
      'https://api.test/sync/google/enter',
      'https://api.test/sync/google/create',
    ]);
    for (const { init } of calls) {
      expect(init).toMatchObject({
        method: 'POST',
        headers: { 'X-Device-Id': DEVICE, 'X-Turnstile-Token': 'person' },
        body: JSON.stringify(PROOF),
      });
    }
  });

  it.each([
    [400, 'invalid_grant'],
    [404, 'account_without_space'],
    [409, 'account_has_space'],
    [409, 'space_has_account'],
    [409, 'already_here'],
  ])('says why the server refuses: %i %s', async (status, error) => {
    const { client } = setUp(reply(status, { error }));
    expect(await client.enterWithGoogle(PROOF)).toEqual({ error });
    expect(await client.createWithGoogle(PROOF)).toEqual({ error });
    expect(await client.linkGoogle(TOKEN, PROOF)).toEqual({ error });
  });

  it('moves with its token in the other space, and links and unlinks as a device', async () => {
    const { client, calls } = setUp(reply(201, { token: TOKEN }));
    await client.enterWithGoogle(PROOF, 'before');
    expect(await client.linkGoogle(TOKEN, PROOF)).toEqual({ done: true });
    expect(await client.unlinkGoogle(TOKEN)).toEqual({ done: true });
    expect(await client.disconnect('before', true)).toEqual({ done: true });
    const own = { Authorization: `Bearer ${TOKEN}` };
    const link = 'https://api.test/sync/google/link';
    expect(calls).toMatchObject([
      { init: { headers: { Authorization: 'Bearer before', 'X-Device-Id': DEVICE } } },
      { url: link, init: { method: 'POST', headers: own, body: JSON.stringify(PROOF) } },
      { url: link, init: { method: 'DELETE', headers: own } },
      { url: 'https://api.test/sync/device?moved=1', init: { method: 'DELETE' } },
    ]);
  });

  it('does not trust an answer without a token', async () => {
    const { client } = setUp(reply(201, { code: SHOWN }));
    expect(await client.enterWithGoogle(PROOF)).toEqual({ error: 'unavailable' });
    expect(await client.createWithGoogle(PROOF)).toEqual({ error: 'unavailable' });
  });

  it('is offered only if the server says so', async () => {
    const { signal } = new AbortController();
    const { client, calls } = setUp(reply(200, { google: true }));
    expect(await client.hasGoogle(signal)).toBe(true);
    expect(calls).toMatchObject([{ url: 'https://api.test/sync/ways', init: { method: 'GET' } }]);
    for (const respond of [
      reply(200, { google: false }),
      reply(200, { google: 'yes' }),
      reply(503, { google: true }),
      cut,
    ]) {
      expect(await setUp(respond).client.hasGoogle(signal)).toBe(false);
    }
  });
});
