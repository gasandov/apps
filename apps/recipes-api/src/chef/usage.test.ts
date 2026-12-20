import { describe, expect, it } from 'vitest';
import { DeviceCounter } from '../guard/device-counter';
import type { GuardBindings } from '../guard/middleware';
import { createUsageRoutes } from './usage';

const DEVICE = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function fakeEnv(limit: string, used: number): GuardBindings {
  const store = new Map<string, unknown>();
  if (used > 0) store.set('chef', { day: new Date().toISOString().slice(0, 10), count: used });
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

function getUsage(env: GuardBindings, headers: Record<string, string>) {
  return createUsageRoutes().request('/usage', { headers }, env);
}

describe('GET /usage', () => {
  it('reports what is left without using a request', async () => {
    const env = fakeEnv('10', 4);
    const first = await getUsage(env, { 'X-Device-Id': DEVICE });
    expect(await first.json()).toEqual({ remaining: 6, limit: 10 });
    const second = await getUsage(env, { 'X-Device-Id': DEVICE });
    expect(await second.json()).toEqual({ remaining: 6, limit: 10 });
  });

  it('reports the full limit for a new device', async () => {
    const res = await getUsage(fakeEnv('10', 0), { 'X-Device-Id': DEVICE });
    expect(await res.json()).toEqual({ remaining: 10, limit: 10 });
  });

  it('returns 400 for a missing or malformed device ID', async () => {
    expect((await getUsage(fakeEnv('10', 0), {})).status).toBe(400);
    expect((await getUsage(fakeEnv('10', 0), { 'X-Device-Id': 'nope' })).status).toBe(400);
  });
});
