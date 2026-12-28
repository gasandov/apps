import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { consume, dayKey, parseLimit } from './limits';
import { DeviceCounter } from './device-counter';
import { countAll, guestGuard, type GuardBindings } from './middleware';

describe('consume', () => {
  it('counts up to the limit then refuses without counting', () => {
    const first = consume(undefined, '2026-12-20', 2);
    expect(first).toMatchObject({ allowed: true, remaining: 1 });
    const second = consume(first.state, '2026-12-20', 2);
    expect(second).toMatchObject({ allowed: true, remaining: 0 });
    const third = consume(second.state, '2026-12-20', 2);
    expect(third).toMatchObject({ allowed: false, remaining: 0 });
    expect(third.state.count).toBe(2);
  });

  it('starts again on a new day', () => {
    const full = consume({ day: '2026-12-20', count: 10 }, '2026-12-21', 10);
    expect(full).toMatchObject({ allowed: true, remaining: 9 });
  });

  it('refuses everything when the limit is 0', () => {
    expect(consume(undefined, '2026-12-20', 0).allowed).toBe(false);
  });
});

describe('dayKey and parseLimit', () => {
  it('uses the UTC day', () => {
    expect(dayKey(new Date('2026-12-20T23:59:59Z'))).toBe('2026-12-20');
  });

  it('reads config and falls back to defaults', () => {
    expect(parseLimit('25', 'chef')).toBe(25);
    expect(parseLimit(undefined, 'chef')).toBe(10);
    expect(parseLimit(undefined, 'import')).toBe(3);
    expect(parseLimit('abc', 'import')).toBe(3);
    expect(parseLimit('-1', 'chef')).toBe(10);
  });
});

const DEVICE = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function fakeEnv(limit: string): GuardBindings {
  const store = new Map<string, unknown>();
  const counter = new DeviceCounter({
    storage: {
      get: async <T>(key: string) => store.get(key) as T | undefined, // test fake: values are DayCount
      put: async (key, value) => {
        store.set(key, value);
      },
    },
  });
  return {
    DEVICE_COUNTER: { idFromName: (name) => name, get: () => counter },
    TURNSTILE_SECRET: 'secret',
    CHEF_DAILY_LIMIT: limit,
  };
}

function buildApp(turnstileOk: boolean) {
  const fetcher: typeof fetch = async () => Response.json({ success: turnstileOk });
  const app = new Hono<{ Bindings: GuardBindings }>();
  app.post('/chef', guestGuard('chef', fetcher), (c) => c.json({ ok: true }));
  return app;
}

function call(
  app: ReturnType<typeof buildApp>,
  env: GuardBindings,
  headers: Record<string, string>,
) {
  return app.request('/chef', { method: 'POST', headers }, env);
}

const good = { 'X-Device-Id': DEVICE, 'X-Turnstile-Token': 'tok' };

describe('guestGuard', () => {
  it('lets a valid request through and reports what is left', async () => {
    const res = await call(buildApp(true), fakeEnv('2'), good);
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Remaining')).toBe('1');
  });

  it('returns 429 once the daily limit is used', async () => {
    const app = buildApp(true);
    const env = fakeEnv('1');
    expect((await call(app, env, good)).status).toBe(200);
    const res = await call(app, env, good);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'daily_limit', remaining: 0 });
  });

  it('returns 403 when Turnstile fails and does not count the request', async () => {
    const env = fakeEnv('1');
    expect((await call(buildApp(false), env, good)).status).toBe(403);
    expect((await call(buildApp(true), env, good)).status).toBe(200);
  });

  it('returns 403 without a Turnstile token', async () => {
    const res = await call(buildApp(true), fakeEnv('1'), { 'X-Device-Id': DEVICE });
    expect(res.status).toBe(403);
  });

  it('returns 400 for a missing or malformed device ID', async () => {
    const app = buildApp(true);
    const env = fakeEnv('1');
    expect((await call(app, env, { 'X-Turnstile-Token': 't' })).status).toBe(400);
    expect((await call(app, env, { 'X-Device-Id': 'nope', 'X-Turnstile-Token': 't' })).status).toBe(
      400,
    );
  });
});

describe('countAll', () => {
  const steps = [
    { name: 'network', limit: 2, peek: true },
    { name: 'device', limit: 2, peek: false },
  ];
  const countersThat = (answer: () => Promise<Response>): GuardBindings['DEVICE_COUNTER'] => ({
    idFromName: (name) => name,
    get: () => ({ fetch: answer }),
  });

  // Going on would leave whoever asks without any limit.
  it.each([
    ['fails', () => Promise.reject(new Error('Unavailable'))],
    ['says something else', async () => Response.json({ error: 'bad_request' }, { status: 400 })],
    ['gives half an answer', async () => Response.json({ allowed: true })],
    ['does not answer JSON', async () => new Response('Internal error', { status: 500 })],
  ])('lets nobody go on when a counter %s', async (_, answer) => {
    expect(await countAll(countersThat(answer), 'sync_create', steps)).toBe('counter_unavailable');
  });

  it('stops at the first that has none left, also if it only reads it', async () => {
    let asked = 0;
    const none = countersThat(async () => {
      asked++;
      return Response.json({ allowed: true, remaining: 0 });
    });
    expect(await countAll(none, 'sync_create', steps)).toBe('daily_limit');
    expect(asked).toBe(1);
  });
});
