import { describe, expect, it, vi } from 'vitest';
import { DeviceCounter } from '../guard/device-counter';
import type { GuardBindings } from '../guard/middleware';
import { createTestDatabase } from '../sync/test-database';
import { createGoogleRoutes } from './routes';

/** Who may start a sign-in, and what it counts, without going as far as the library. */

const START = `/start?to=web&challenge=${'a'.repeat(64)}`;

/** Going on after any of these would leave no limits at all. */
const BROKEN = [
  ['fails', () => Promise.reject(new Error('Counter unavailable'))],
  ['says something else', async () => Response.json({ error: 'bad_request' }, { status: 400 })],
  ['does not answer JSON', async () => new Response('Internal error', { status: 500 })],
] as const;

/** A real counter, which notes what it writes, unless `answer` takes its place. */
function setup(limit = 50, answer?: () => Promise<Response>) {
  const asked: unknown[] = [];
  const written: unknown[] = [];
  const stored = new Map<string, unknown>();
  const counter = new DeviceCounter({
    storage: {
      get: async <T>(key: string) => stored.get(key) as T | undefined, // Test fake: what `put` got.
      put: async (key, value) => {
        written.push(value);
        stored.set(key, value);
      },
    },
  });
  const DEVICE_COUNTER: GuardBindings['DEVICE_COUNTER'] = {
    idFromName: (name) => name,
    get: (name) => ({
      fetch: (request) => {
        asked.push(name);
        return answer ? answer() : counter.fetch(request);
      },
    }),
  };
  const env = {
    DEVICE_COUNTER,
    TURNSTILE_SECRET: '',
    DB: createTestDatabase().db,
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
    BETTER_AUTH_SECRET: 'q7Vd2Zp9LxT4mWb8RkY3nHc6JsF1gUeA',
    API_ORIGIN: 'https://api.example',
    SITE_ORIGIN: 'https://recetas.example',
    GOOGLE_START_IP_LIMIT: String(limit),
  };
  const ask = (headers: Readonly<Record<string, string>> = {}, method = 'GET') =>
    createGoogleRoutes().request(
      START,
      { method, headers: { 'CF-Connecting-IP': '192.0.2.7', ...headers } },
      env,
    );
  return { ask, asked, written };
}

describe('starting a sign-in', () => {
  it.each([
    ['a picture', { 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' }, 'GET'],
    ['a script', { 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Dest': 'empty' }, 'GET'],
    ['a request without a target', { 'Sec-Fetch-Mode': 'cors' }, 'GET'],
    ['a frame', { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'iframe' }, 'GET'],
    ['a HEAD request', {}, 'HEAD'],
  ])('refuses %s of any site, and does not count it', async (_, headers, method) => {
    const { ask, asked } = setup();
    const response = await ask(headers, method);
    expect(response.status).toBe(400);
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(asked).toEqual([]);
  });

  it.each([
    ['a browser that says so', { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' }],
    ['an older one', {}],
  ])('lets a person in with %s, after reading the counter', async (_, headers) => {
    const { ask, asked, written } = setup();
    const response = await ask(headers);
    expect(response.headers.get('Location')).toContain('https://accounts.google.com/');
    expect(asked).toEqual(['ip:192.0.2.7', 'ip:192.0.2.7']);
    expect(written).toHaveLength(1);
  });

  it('writes nothing for those over the limit', async () => {
    const { ask, written } = setup(2);
    for (let count = 0; count < 5; count++) await ask();
    expect((await ask()).headers.get('Location')).toMatch(/#google-error=daily_limit$/);
    expect(written).toHaveLength(2);
  });

  it.each(BROKEN)('refuses when the counter %s', async (_, answer) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await setup(50, answer).ask();
    expect(response.headers.get('Location')).toBe(
      'https://recetas.example/settings#google-error=failed',
    );
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(log.mock.calls).toEqual([['Google sign-in failed: counter']]);
    log.mockRestore();
  });
});
