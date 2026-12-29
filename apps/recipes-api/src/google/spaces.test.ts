import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE } from '../sync/connections';
import { hashSecret, newToken } from '../sync/secrets';
import { createTestServer } from '../sync/test-server';
import { createGrant, GRANT_MS } from './grants';

/** Entering spaces with Google, with the real routes, database and room in Cloudflare's runtime. */

const { server, worker, start } = createTestServer({
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  BETTER_AUTH_SECRET: 'q7Vd2Zp9LxT4mWb8RkY3nHc6JsF1gUeA',
  API_ORIGIN: 'https://api.example',
  SITE_ORIGIN: 'https://recetas.example',
  SYNC_CREATE_IP_LIMIT: 1000,
  SYNC_JOIN_IP_LIMIT: 1000,
});
// Less than the server's: here nothing waits for long, so a broken one fails soon.
vi.setConfig({ testTimeout: 15_000 });
let url: URL;
beforeAll(async () => {
  url = await start();
}, 60_000);
afterAll(() => server.close());

const TABLES = ['sync_spaces', 'sync_codes', 'sync_devices', 'google_links', 'google_grants'];
const database = async () => (await worker.getEnv()).DB;
const run = async (query: string, ...values: unknown[]) =>
  (
    await (
      await database()
    )
      .prepare(query)
      .bind(...values)
      .all()
  ).results;
/** All that the database has, but for the tickets. */
const everything = () => Promise.all(TABLES.map((table) => run(`SELECT * FROM ${table}`)));

beforeEach(async () => {
  for (const table of ['sync_spaces', 'google_grants']) await run(`DELETE FROM ${table}`);
});

/** What the app has after someone signed in with the account. */
async function signIn(account: string, now = Date.now()) {
  const verifier = newToken();
  const challenge = await hashSecret(verifier);
  return { grant: await createGrant(await database(), account, { challenge }, now), verifier };
}
type Proof = Awaited<ReturnType<typeof signIn>>;

type Answer = Readonly<{ status: number; code?: string; token: string; [field: string]: unknown }>;

/** A phone or browser, with an ID of its own. */
function newDevice(id: string = crypto.randomUUID(), botCheck = 'person') {
  async function ask(
    method: string,
    path: string,
    { token, body }: { token?: string; body?: unknown } = {},
  ): Promise<Answer> {
    const response = await fetch(new URL(`/sync${path}`, url), {
      method,
      headers: {
        'X-Device-Id': id,
        'X-Turnstile-Token': botCheck,
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { token: '', ...(text.startsWith('{') && JSON.parse(text)), status: response.status };
  }
  return {
    id,
    ask,
    createSpace: () => ask('POST', '/spaces'),
    join: (code?: string) => ask('POST', '/devices', { body: { code } }),
    enter: (proof: Proof, token?: string) => ask('POST', '/google/enter', { token, body: proof }),
    create: (proof: Proof) => ask('POST', '/google/create', { body: proof }),
    link: (token: string, proof: Proof) => ask('POST', '/google/link', { token, body: proof }),
    unlink: (token: string) => ask('DELETE', '/google/link', { token }),
    disconnect: (token: string, query = '') => ask('DELETE', `/device${query}`, { token }),
    replaceCode: (token: string) => ask('POST', '/code', { token }),
    ticket: (token: string) => ask('POST', '/ticket', { token }),
    deleteSpace: (token: string) => ask('DELETE', '/space', { token }),
  };
}

/** Where a token leads, or undefined if nowhere. */
async function spaceOf({ token }: Pick<Answer, 'token'>): Promise<unknown> {
  const [row] = await run(
    'SELECT space_id FROM sync_devices WHERE token_hash = ?',
    await hashSecret(token),
  );
  return row?.space_id;
}

/** An account with a space, made with a device. */
async function accountWithSpace(account: string) {
  const device = newDevice();
  const created = await device.create(await signIn(account));
  expect(created.status).toBe(201);
  return { device, ...created, space: await spaceOf(created) };
}

describe('entering', () => {
  it("joins the account's space, once for each grant", async () => {
    const { space } = await accountWithSpace('ana');
    await accountWithSpace('beto');
    const proof = await signIn('ana');
    const phone = newDevice();
    const entered = await phone.enter(proof);
    expect(entered).toEqual({ status: 201, token: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await spaceOf(entered)).toBe(space);
    expect((await phone.ticket(entered.token)).status).toBe(201);
    expect(await phone.enter(proof)).toMatchObject({ status: 400, error: 'invalid_grant' });
    expect((await phone.ticket(entered.token)).status).toBe(201);
  });

  it('never creates a space unasked, and lets the same grant create it', async () => {
    const proof = await signIn('ana');
    const phone = newDevice();
    const before = await everything();
    expect(await phone.enter(proof)).toMatchObject({ status: 404, error: 'account_without_space' });
    expect(await everything()).toEqual(before);
    const created = await phone.create(proof);
    expect(created).toEqual({
      status: 201,
      code: expect.stringMatching(/^(\w{4}-){6}\w{4}$/),
      token: expect.any(String),
    });
    // Both ways lead there.
    const [byCode, byGoogle] = [
      await newDevice().join(created.code),
      await newDevice().enter(await signIn('ana')),
    ];
    expect(await spaceOf(byCode)).toBe(await spaceOf(created));
    expect(await spaceOf(byGoogle)).toBe(await spaceOf(created));
  });

  it('takes no grant that is not of this device, has expired or is broken', async () => {
    await accountWithSpace('ana');
    const [good, other] = [await signIn('ana'), await signIn('beto')];
    const phone = newDevice();
    const { token } = await phone.createSpace();
    // Other devices, as these have a few attempts a day.
    const asks = [
      (one: Proof) => newDevice().enter(one),
      (one: Proof) => newDevice().create(one),
      (one: Proof) => phone.link(token, one),
    ];
    const before = await everything();
    const broken: Proof[] = [
      { ...good, verifier: other.verifier },
      { ...good, grant: newToken() },
      { ...good, grant: undefined },
      { grant: "' OR 1=1 --", verifier: good.verifier },
    ];
    for (const proof of broken) {
      for (const ask of asks) {
        expect(await ask(proof)).toMatchObject({ status: 400, error: 'invalid_grant' });
      }
    }
    expect(await everything()).toEqual(before);
    const expired = await signIn('ana', Date.now() - GRANT_MS);
    for (const ask of asks) {
      expect(await ask(expired)).toMatchObject({ status: 400, error: 'invalid_grant' });
    }
  });

  it('gives a new token to a device whose answer was lost, and closes the old one', async () => {
    const { space } = await accountWithSpace('ana');
    const phone = newDevice();
    const lost = await phone.enter(await signIn('ana'));
    const { ticket } = await phone.ticket(lost.token);
    const socket = new WebSocket(`${url.origin.replace('http', 'ws')}/sync/ws?ticket=${ticket}`);
    const closed = new Promise((resolve) =>
      socket.addEventListener('close', ({ code }) => resolve(code)),
    );
    await new Promise((resolve) => socket.addEventListener('open', resolve));
    const again = await phone.enter(await signIn('ana'));
    expect(await spaceOf(again)).toBe(space);
    expect(await spaceOf(lost)).toBeUndefined();
    expect(await closed).toBe(CLOSE.revoked);
    expect(await run('SELECT id FROM sync_devices WHERE device_id = ?', phone.id)).toHaveLength(1);
  });

  it('also finds the space whose code was lost with the answer', async () => {
    const lost = await accountWithSpace('ana');
    const again = await lost.device.enter(await signIn('ana'));
    expect(await spaceOf(again)).toBe(lost.space);
    expect(await lost.device.replaceCode(again.token)).toMatchObject({ googleRemoved: false });
  });
});

describe('moving from another space', () => {
  it('keeps the old space and its token, and tells its other devices once it is done', async () => {
    const { space } = await accountWithSpace('ana');
    const [phone, tablet] = [newDevice(), newDevice()];
    const old = await phone.createSpace();
    const stays = await tablet.join(old.code);

    const moved = await phone.enter(await signIn('ana'), old.token);
    expect(await spaceOf(moved)).toBe(space);
    // It may still go back.
    for (const [device, { token }] of [
      [tablet, stays],
      [phone, old],
      [phone, moved],
    ] as const) {
      const ticket = await device.ticket(token);
      expect(ticket.status).toBe(201);
      expect(ticket).not.toHaveProperty('spaceMovedAt');
    }
    const before = Date.now();
    expect((await phone.disconnect(old.token, '?moved=1')).status).toBe(204);
    expect((await phone.disconnect(old.token, '?moved=1')).status).toBe(401);
    const here = await tablet.ticket(stays.token);
    expect(here).toMatchObject({ status: 201, google: 'none' });
    expect(here.spaceMovedAt).toBeGreaterThanOrEqual(before);
    expect(await phone.ticket(moved.token)).not.toHaveProperty('spaceMovedAt');
    expect((await newDevice().join(old.code)).status).toBe(201);

    // Once the old space has an account, it is a place to stay.
    expect((await tablet.link(stays.token, await signIn('beto'))).status).toBe(204);
    expect(await tablet.ticket(stays.token)).not.toHaveProperty('spaceMovedAt');
  });

  it('tells nobody to leave a space that has an account of its own', async () => {
    const { space } = await accountWithSpace('ana');
    const { code, device, token } = await accountWithSpace('beto');
    const phone = newDevice();
    const old = await phone.join(code);
    expect(await spaceOf(await phone.enter(await signIn('ana'), old.token))).toBe(space);
    expect((await phone.disconnect(old.token, '?moved=1')).status).toBe(204);
    expect((await device.ticket(token)).status).toBe(201);
    expect(await device.ticket(token)).not.toHaveProperty('spaceMovedAt');
  });

  it('tells nobody of a device that only leaves, or goes back', async () => {
    await accountWithSpace('ana');
    const [phone, tablet] = [newDevice(), newDevice()];
    const old = await phone.createSpace();
    const stays = await tablet.join(old.code);
    const moved = await phone.enter(await signIn('ana'), old.token);
    expect((await phone.disconnect(moved.token)).status).toBe(204);
    expect(await phone.ticket(old.token)).toMatchObject({ status: 201 });
    expect((await phone.disconnect(old.token)).status).toBe(204);
    expect(await tablet.ticket(stays.token)).not.toHaveProperty('spaceMovedAt');
  });

  it('changes nothing for a device that is already there', async () => {
    const { device, token } = await accountWithSpace('ana');
    const before = await everything();
    const proof = await signIn('ana');
    expect(await device.enter(proof, token)).toMatchObject({ status: 409, error: 'already_here' });
    await run('DELETE FROM google_grants WHERE challenge = ?', await hashSecret(proof.verifier));
    expect(await everything()).toEqual(before);
  });

  it('goes on without the mark if the old token is no longer good', async () => {
    const { space } = await accountWithSpace('ana');
    expect(await spaceOf(await newDevice().enter(await signIn('ana'), newToken()))).toBe(space);
  });
});

describe('linking', () => {
  it('gives the account to the space, and is fine to repeat', async () => {
    const phone = newDevice();
    const { token } = await phone.createSpace();
    expect(await phone.ticket(token)).toMatchObject({ google: 'none' });
    const proof = await signIn('ana');
    expect((await phone.link(token, proof)).status).toBe(204);
    expect(await phone.link(token, proof)).toMatchObject({ status: 400, error: 'invalid_grant' });
    expect((await phone.link(token, await signIn('ana'))).status).toBe(204);
    expect(await phone.ticket(token)).toMatchObject({ google: 'this_device' });
    const entered = await newDevice().enter(await signIn('ana'));
    expect(await spaceOf(entered)).toBe(await spaceOf({ token }));
  });

  it('asks first if the account has another space, and the grant is still good to enter it', async () => {
    const { space } = await accountWithSpace('ana');
    const phone = newDevice();
    const { token } = await phone.createSpace();
    const proof = await signIn('ana');
    await run('UPDATE sync_spaces SET moved_at = 1'); // A refusal keeps the mark too.
    const before = await everything();
    expect(await phone.link(token, proof)).toMatchObject({
      status: 409,
      error: 'account_has_space',
    });
    expect(await phone.create(proof)).toMatchObject({ status: 409, error: 'account_has_space' });
    expect(await everything()).toEqual(before);
    expect(await spaceOf(await phone.enter(proof, token))).toBe(space);
  });

  it('refuses a second account, and a device that is in no space', async () => {
    const { code } = await accountWithSpace('ana');
    const phone = newDevice();
    const { token } = await phone.join(code);
    const proof = await signIn('beto');
    await run('UPDATE sync_spaces SET moved_at = 1'); // A refusal keeps the mark too.
    const before = await everything();
    expect(await phone.link(token, proof)).toMatchObject({
      status: 409,
      error: 'space_has_account',
    });
    for (const strange of ['', newToken()]) {
      expect(await phone.link(strange, proof)).toMatchObject({
        status: 401,
        error: 'invalid_token',
      });
    }
    expect(await everything()).toEqual(before);
    expect(await phone.ticket(token)).toMatchObject({ google: 'other_device' });
  });
});

describe('unlinking', () => {
  it('takes away only that way in, also when repeated', async () => {
    const { device, token, code, space } = await accountWithSpace('ana');
    const other = await accountWithSpace('beto');
    const phone = newDevice();
    const joined = await phone.join(code);
    for (let time = 0; time < 2; time++) {
      expect((await phone.unlink(joined.token)).status).toBe(204);
    }
    expect(await device.ticket(token)).toMatchObject({ status: 201, google: 'none' });
    expect(await spaceOf(await newDevice().join(code))).toBe(space);
    expect(await newDevice().enter(await signIn('ana'))).toMatchObject({ status: 404 });
    expect(await other.device.ticket(other.token)).toMatchObject({ google: 'this_device' });
    expect(await phone.unlink(newToken())).toMatchObject({ status: 401, error: 'invalid_token' });

    // A device of the account that left is not one of the next.
    await phone.link(joined.token, await signIn('carla'));
    expect(await device.ticket(token)).toMatchObject({ google: 'other_device' });
  });
});

describe('replacing the code', () => {
  it('keeps the account if a device of its own asks, whose person can come back', async () => {
    const { token, device, space } = await accountWithSpace('ana');
    const laptop = newDevice();
    const entered = await laptop.enter(await signIn('ana'));
    expect(await laptop.replaceCode(entered.token)).toMatchObject({
      status: 200,
      googleRemoved: false,
    });
    expect((await device.ticket(token)).status).toBe(401);
    expect(await spaceOf(await device.enter(await signIn('ana')))).toBe(space);
  });

  it('takes it away if another asks, or who was disconnected could come back with it', async () => {
    const { code, device, token } = await accountWithSpace('ana');
    const phone = newDevice();
    const joined = await phone.join(code);
    expect(await phone.ticket(joined.token)).toMatchObject({ google: 'other_device' });
    const replaced = await phone.replaceCode(joined.token);
    expect(replaced).toMatchObject({ status: 200, googleRemoved: true });
    expect((await device.ticket(token)).status).toBe(401);
    expect(await device.enter(await signIn('ana'))).toMatchObject({ status: 404 });
    expect(await phone.ticket(joined.token)).toMatchObject({ google: 'none' });
    expect(await phone.replaceCode(joined.token)).toMatchObject({ googleRemoved: false });
    expect((await newDevice().join(replaced.code)).status).toBe(404); // Replaced again since.
  });

  it('changes nothing with a token that is not good', async () => {
    await accountWithSpace('ana');
    const before = await everything();
    expect((await newDevice().replaceCode(newToken())).status).toBe(401);
    expect(await everything()).toEqual(before);
  });
});

describe('deleting the cloud data', () => {
  it('works for a person who has only Google, and leaves nothing of the account', async () => {
    const { space } = await accountWithSpace('ana');
    const other = await accountWithSpace('beto');
    await signIn('ana');
    const otherProof = await signIn('beto');
    const phone = newDevice();
    const { token } = await phone.enter(await signIn('ana'));
    expect((await phone.deleteSpace(token)).status).toBe(204);
    const left = JSON.stringify(await everything());
    expect(left).not.toContain('ana');
    expect(left).not.toContain(String(space));
    // Nothing of the other one is touched, and the account can start again.
    expect(await spaceOf(await newDevice().enter(otherProof))).toBe(other.space);
    const again = await phone.create(await signIn('ana'));
    expect(await spaceOf(again)).not.toBe(space);
  });
});

describe('at the same moment', () => {
  const count = async (table: string) => (await run(`SELECT * FROM ${table}`)).length;

  it('gives an account one space, however many ask, and the others may enter it', async () => {
    const devices = Array.from({ length: 8 }, () => newDevice());
    const proofs = await Promise.all(devices.map(() => signIn('ana')));
    const answers = await Promise.all(
      devices.map((device, index) => device.create(proofs[index] ?? { verifier: '', grant: '' })),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([201, ...Array(7).fill(409)]);
    expect(await count('sync_spaces')).toBe(1);
    const late = answers.findIndex(({ status }) => status === 409);
    const entered = await devices[late]?.enter(proofs[late] ?? { verifier: '', grant: '' });
    expect(entered?.status).toBe(201);
  });

  it('gives one place for a grant that is sent many times', async () => {
    await accountWithSpace('ana');
    const [toEnter, toCreate] = [await signIn('ana'), await signIn('beto')];
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => [
        newDevice().enter(toEnter),
        newDevice().create(toCreate),
      ]).flat(),
    );
    expect(answers.filter(({ status }) => status === 201)).toHaveLength(2);
    expect(await count('sync_spaces')).toBe(2);
    expect(await count('sync_devices')).toBe(3);
  });

  it('links one account to one of two spaces, and one of two accounts to a space', async () => {
    const [one, two] = [newDevice(), newDevice()];
    const [first, second] = [await one.createSpace(), await two.createSpace()];
    const spaces = await Promise.all([
      one.link(first.token, await signIn('ana')),
      two.link(second.token, await signIn('ana')),
    ]);
    expect(spaces.map(({ status }) => status).sort()).toEqual([204, 409]);
    await run('DELETE FROM google_links');
    const accounts = await Promise.all([
      one.link(first.token, await signIn('ana')),
      one.link(first.token, await signIn('beto')),
    ]);
    expect(accounts.map(({ status }) => status).sort()).toEqual([204, 409]);
    expect(await count('google_links')).toBe(1);
  });
});

it('changes nothing, not even the grant, if it stops half way', async () => {
  await accountWithSpace('ana');
  const phone = newDevice();
  const { token } = await phone.createSpace();
  const [ana, beto] = [await signIn('ana'), await signIn('beto')];
  const actions = [
    () => phone.enter(ana, token),
    () => phone.create(beto),
    () => phone.link(token, beto),
  ];
  const before = await everything();
  // The last statement of each fails.
  await run(
    `CREATE TRIGGER stop BEFORE UPDATE ON google_grants BEGIN SELECT RAISE(ABORT, 'stop'); END`,
  );
  try {
    for (const action of actions) expect((await action()).status).toBe(500);
  } finally {
    await run('DROP TRIGGER stop');
  }
  expect(await everything()).toEqual(before);
  expect((await phone.enter(ana, token)).status).toBe(201);
  expect((await phone.link(token, beto)).status).toBe(204);
});

describe('limits', () => {
  it('asks for a person, as when creating or joining, and spends nothing without one', async () => {
    const proof = await signIn('ana');
    const robot = newDevice(undefined, '');
    for (const ask of [robot.enter, robot.create]) {
      expect(await ask(proof)).toMatchObject({ status: 403, error: 'bot_check_failed' });
    }
    expect((await newDevice().create(proof)).status).toBe(201);
  });

  it('counts with those of the code, and does not count a broken grant', async () => {
    const [phone, proof] = [newDevice(), await signIn('ana')];
    for (let time = 0; time < 3; time++) {
      expect((await phone.create({ ...proof, grant: '' })).status).toBe(400);
    }
    for (let time = 0; time < 3; time++) expect((await phone.createSpace()).status).toBe(201);
    expect(await phone.create(proof)).toMatchObject({ status: 429, error: 'daily_limit' });
    for (let time = 0; time < 10; time++) expect((await phone.enter(proof)).status).toBe(404);
    expect(await phone.enter(proof)).toMatchObject({ status: 429, error: 'daily_limit' });
    expect((await newDevice().create(proof)).status).toBe(201);
  });
});

it('writes neither grants nor tokens in the log', async () => {
  const proof = await signIn('ana');
  const phone = newDevice();
  const { token, code } = await phone.create(proof);
  await phone.replaceCode(token);
  await phone.unlink(token);
  const logs = JSON.stringify(server.getLogs());
  for (const secret of [proof.grant, proof.verifier, token, code]) {
    expect(secret).toBeTruthy();
    expect(logs).not.toContain(secret);
  }
});
