import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashSecret, newToken } from '../sync/secrets';
import { createTestServer } from '../sync/test-server';
import { createGrant, GRANT_MS } from './grants';
import { STATE_MS } from './sign-in';
import { goTo } from './test-browser';
import {
  CLIENT,
  codeFrom,
  GOOGLE_TOKENS,
  OTHER_CALL,
  PERSON,
  spendGrant,
  type FakeCode,
} from './test-google';

/** Signing in with a fake Google, with the real routes, library and database in Cloudflare's runtime. */

const SITE = 'https://recetas.example';
const API = 'https://api.example';
const COOKIE_SECRET = 'q7Vd2Zp9LxT4mWb8RkY3nHc6JsF1gUeA';
const SETUP = {
  GOOGLE_CLIENT_ID: CLIENT.id,
  GOOGLE_CLIENT_SECRET: CLIENT.secret,
  BETTER_AUTH_SECRET: COOKIE_SECRET,
  API_ORIGIN: API,
  SITE_ORIGIN: SITE,
};
const LIMIT = 4;

const { server, worker, start } = createTestServer({
  ...SETUP,
  GOOGLE_START_IP_LIMIT: LIMIT,
  // Where the library would tell its authors about us, if it were on.
  BETTER_AUTH_TELEMETRY_ENDPOINT: 'https://telemetry.example',
});
let url: URL;
let people = 0;
beforeAll(async () => {
  url = await start();
}, 60_000);
afterAll(() => server.close());
beforeEach(() => server.clearLogs());
// The library loads in the first test, and would do it then.
afterEach(() => expect(JSON.stringify(server.getLogs())).not.toContain(OTHER_CALL));

/** A browser at an address of its own, unless a test gives one. */
function visit(path: string, { cookie = '', ip = '' } = {}): Promise<Response> {
  return goTo(new URL(path, url), {
    Cookie: cookie,
    'CF-Connecting-IP': ip || `10.0.${people++ >> 8}.${people & 255}`,
  });
}
const placeOf = (response: Response) => response.headers.get('Location') ?? '';
const cookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ');

/** What an app does: makes its secret and opens the browser. */
async function begin() {
  const verifier = newToken();
  const response = await visit(`/auth/start?to=web&challenge=${await hashSecret(verifier)}`);
  const google = new URL(placeOf(response));
  return { verifier, response, google, cookie: cookieOf(response) };
}
type Begun = Awaited<ReturnType<typeof begin>>;

/** The address where Google sends the person who said yes. */
function answerTo({ google }: Begun, code: Partial<FakeCode> = {}): string {
  const { state = '', code_challenge: pkce = '' } = Object.fromEntries(google.searchParams);
  const text = codeFrom({ sub: '1001', pkce, ...code });
  return `/auth/callback/google?${new URLSearchParams({ state, code: text })}`;
}
const grantIn = (response: Response) => placeOf(response).split('#google=')[1] ?? '';

async function database() {
  const { DB } = await worker.getEnv();
  return DB;
}
const rowsOf = async (table: string): Promise<unknown[]> =>
  (await (await database()).prepare(`SELECT * FROM ${table}`).all()).results;

describe('signing in', () => {
  it('goes to Google and back to the web version with a grant for that account', async () => {
    const begun = await begin();
    const { response, google, cookie, verifier } = begun;
    expect(response.status).toBe(302);
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(google.searchParams)).toEqual({
      response_type: 'code',
      client_id: CLIENT.id,
      redirect_uri: `${API}/auth/callback/google`,
      scope: 'openid email',
      prompt: 'select_account',
      state: expect.stringMatching(/^.{32,}$/),
      code_challenge: expect.stringMatching(/^.{43}$/),
      code_challenge_method: 'S256',
    });
    const [header = '', ...others] = response.headers.getSetCookie();
    expect(others).toEqual([]);
    // All of them: with `Domain`, the other Workers of the account would get it too.
    const [pair = '', ...attributes] = header.split('; ');
    expect(pair).toMatch(/^__Secure-recipes\.oauth_state=[0-9a-f]+$/);
    expect(attributes.sort()).toEqual([
      'HttpOnly',
      'Max-Age=600',
      'Path=/auth',
      'SameSite=Lax',
      'Secure',
    ]);

    const back = await visit(answerTo(begun, { sub: '2002' }), { cookie });
    expect(back.status).toBe(302);
    expect(placeOf(back).startsWith(`${SITE}/settings#google=`)).toBe(true);
    // Nothing stays in the browser: no session, and the cookie of the start is taken away.
    expect(back.headers.getSetCookie()).toEqual([expect.stringMatching(/=; .*Max-Age=0/)]);
    expect(back.headers.get('Cache-Control')).toBe('no-store');
    expect(back.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(await spendGrant(await database(), { grant: grantIn(back), verifier })).toBe('2002');
  });

  it('keeps apart two people who come back at the same moment', async () => {
    const begun = await Promise.all(Array.from({ length: 12 }, () => begin()));
    const subs = await Promise.all(
      begun.map(async (one, index) => {
        const back = await visit(answerTo(one, { sub: `30${index}` }), one);
        const { verifier } = one;
        return spendGrant(await database(), { grant: grantIn(back), verifier });
      }),
    );
    expect(subs).toEqual(begun.map((_, index) => `30${index}`));
  });

  it('stores and logs nothing of the person but the ID of the account', async () => {
    const begun = await begin();
    const back = await visit(answerTo(begun, { sub: '4004' }), begun);
    await visit(answerTo(begun, { sub: '4004', pkce: 'another' }), begun); // Google refuses this one.
    const grant = grantIn(back);
    expect(grant).not.toBe('');
    expect(await rowsOf('google_grants')).toContainEqual({
      grant_hash: await hashSecret(grant),
      google_sub: '4004',
      challenge: await hashSecret(begun.verifier),
      expires_at: expect.any(Number),
    });
    const tables = await (
      await database()
    )
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '%google%'")
      .all();
    expect(tables.results).toEqual([{ name: 'google_links' }, { name: 'google_grants' }]);

    const state = begun.google.searchParams.get('state') ?? '';
    const secrets = [
      ...Object.values(PERSON),
      ...Object.values(GOOGLE_TOKENS),
      CLIENT.secret,
      COOKIE_SECRET,
      grant,
      begun.verifier,
    ];
    const stored = JSON.stringify(await rowsOf('google_grants'));
    expect(secrets.filter((secret) => stored.includes(secret))).toEqual([]);
    const logs = JSON.stringify(server.getLogs());
    expect(logs).toContain('Google sign-in failed: callback');
    const unlogged = [...secrets, state, codeFrom({ sub: '4004', pkce: 'another' }), '4004'];
    expect(unlogged.filter((secret) => logs.includes(secret))).toEqual([]);
  });

  it('comes back when the person cancels', async () => {
    const { google, cookie } = await begin();
    const state = google.searchParams.get('state') ?? '';
    const back = await visit(`/auth/callback/google?error=access_denied&state=${state}`, {
      cookie,
    });
    expect(placeOf(back)).toBe(`${SITE}/settings#google-error=cancelled`);
    expect(back.headers.getSetCookie()).toEqual([expect.stringContaining('Max-Age=0')]);
  });
});

describe('an answer that is not for this browser', () => {
  /** The page says so, and there is no grant for anyone. */
  async function expectLost(response: Response) {
    expect(response.status).toBe(400);
    expect(placeOf(response)).toBe('');
    const page = await response.text();
    expect(page).toContain('Vuelve a la app Recetas');
    expect(page).toContain(`href="${SITE}/settings?section=sync"`);
    expect(response.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
  }

  it('is refused without the cookie: someone sent the link of their own sign-in', async () => {
    const attacker = await begin();
    const before = await rowsOf('google_grants');
    await expectLost(await visit(answerTo(attacker)));
    expect(await rowsOf('google_grants')).toEqual(before);
  });

  it('is refused with the cookie of another sign-in', async () => {
    const [attacker, victim] = [await begin(), await begin()];
    const before = await rowsOf('google_grants');
    expect(grantIn(await visit(answerTo(attacker), victim))).toBe('');
    expect(await rowsOf('google_grants')).toEqual(before);
  });

  it('gives a grant that is good for nothing without the secret of the app that started', async () => {
    // Either way: the victim opens the attacker's start, or the attacker's app gets the grant.
    const [attacker, victim] = [await begin(), await begin()];
    const grant = grantIn(await visit(answerTo(victim), victim));
    const db = await database();
    expect(grant).not.toBe('');
    expect(await spendGrant(db, { grant, verifier: attacker.verifier })).toBeUndefined();
    expect(await spendGrant(db, { grant, verifier: '' })).toBeUndefined();
    expect(await spendGrant(db, { grant, verifier: victim.verifier })).toBe('1001');
  });

  it('gives only one grant, also with the cookie kept and after it was spent', async () => {
    const begun = await begin();
    const first = grantIn(await visit(answerTo(begun), begun));
    expect(first).not.toBe('');
    const again = await visit(answerTo(begun, { sub: '6666' }), begun);
    expect(placeOf(again)).toBe(`${SITE}/settings#google-error=failed`);
    const db = await database();
    expect(await spendGrant(db, { grant: first, verifier: begun.verifier })).toBe('1001');
    const afterwards = await visit(answerTo(begun), begun);
    expect(placeOf(afterwards)).toBe(`${SITE}/settings#google-error=failed`);
  });

  it.each([
    ['for another app', { aud: 'another-app' }],
    ['of another issuer', { iss: 'https://evil.example' }],
    ['that is too old', { exp: 1 }],
    ['without an account', { sub: '' }],
  ])('is refused with a token %s', async (_, claims) => {
    const begun = await begin();
    const back = await visit(answerTo(begun, { claims }), begun);
    expect(placeOf(back)).toBe(`${SITE}/settings#google-error=failed`);
  });

  it.each([
    ['no token', null],
    ['one that is not a token', 'texto-secreto'],
    ['one that is not base64', 'a.*texto-secreto*.c'],
    ['one that is not JSON', `a.${btoa('texto-secreto')}.c`],
    ['one with something else', `a.${btoa('null')}.c`],
  ])('is refused, with nothing of it in the log, if Google sends %s', async (_, idToken) => {
    const begun = await begin();
    const back = await visit(answerTo(begun, { idToken }), begun);
    expect(placeOf(back)).toBe(`${SITE}/settings#google-error=failed`);
    expect(back.headers.getSetCookie()).toEqual([expect.stringContaining('Max-Age=0')]);
    const logs = JSON.stringify(server.getLogs());
    expect(logs).toContain('Google sign-in failed: callback');
    expect(logs).not.toMatch(/texto-secreto|SERVER_ERROR|SyntaxError|atob/);
  });

  it('is refused if Google does not take the code', async () => {
    const begun = await begin();
    const back = await visit(answerTo(begun, { pkce: 'another' }), begun);
    expect(placeOf(back)).toBe(`${SITE}/settings#google-error=failed`);
  });

  it('starts only for the web version, never for an address, nor for phones yet', async () => {
    const challenge = await hashSecret(newToken());
    for (const query of [
      `to=https://evil.example&challenge=${challenge}`,
      `to=app&challenge=${challenge}`,
      `challenge=${challenge}`,
      'to=web',
      'to=web&challenge=short',
    ]) {
      await expectLost(await visit(`/auth/start?${query}`));
    }
  });

  it('has no other route of the library', async () => {
    for (const path of ['get-session', 'sign-in/social', 'error', 'ok', 'ended/web']) {
      expect((await visit(`/auth/${path}`)).status).toBe(404);
    }
    const post = await fetch(new URL('/auth/sign-in/social', url), { method: 'POST' });
    expect(post.status).toBe(404);
  });
});

describe('grants', () => {
  it('expire, are spent once, and are deleted by the next sign-in', async () => {
    const db = await database();
    const make = async (sub: string, now: number) => {
      const verifier = newToken();
      const challenge = await hashSecret(verifier);
      const grant = (await createGrant(db, sub, { challenge }, now)) ?? '';
      return { grant, verifier, challenge };
    };
    const now = Date.now() + 5 * GRANT_MS;
    const [old, good] = [await make('old', now), await make('good', now)];
    expect(await spendGrant(db, old, now + GRANT_MS)).toBeUndefined();
    const spent = await Promise.all([spendGrant(db, good, now), spendGrant(db, good, now)]);
    expect(spent.filter(Boolean)).toEqual(['good']);
    expect(JSON.stringify(await rowsOf('google_grants'))).not.toContain('"good"');

    await make('new', now + GRANT_MS);
    expect(await rowsOf('google_grants')).toEqual([expect.objectContaining({ google_sub: 'new' })]);
    // Or a sign-in could give a second one once the first has expired.
    expect(GRANT_MS).toBeGreaterThanOrEqual(STATE_MS);
  });
});

it('limits how many may start from one network, and says so in the app', async () => {
  const ip = '192.0.2.7';
  const ask = async () =>
    placeOf(await visit(`/auth/start?to=web&challenge=${await hashSecret(newToken())}`, { ip }));
  for (let count = 0; count < LIMIT; count++) {
    expect(await ask()).toContain('https://accounts.google.com/');
  }
  expect(await ask()).toBe(`${SITE}/settings#google-error=daily_limit`);
});

describe('a link', () => {
  it('keeps an account in one space, a space with one account, and goes with the space', async () => {
    const db = await database();
    const add = (query: string) => db.prepare(query).run();
    await add("INSERT INTO sync_spaces (id, created_at) VALUES ('a', 1), ('b', 1)");
    await add("INSERT INTO google_links VALUES ('one', 'a', 1)");
    await expect(add("INSERT INTO google_links VALUES ('one', 'b', 1)")).rejects.toThrow('UNIQUE');
    await expect(add("INSERT INTO google_links VALUES ('two', 'a', 1)")).rejects.toThrow('UNIQUE');
    await add("DELETE FROM sync_spaces WHERE id = 'a'");
    expect(await rowsOf('google_links')).toEqual([]);
  });
});
