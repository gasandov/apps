import { describe, expect, it } from 'vitest';
import { DeviceCounter } from '../guard/device-counter';
import { isRecord } from '../guard/parse';
import { ipCounterName } from './guard';
import { createSyncRoutes, type SyncBindings } from './routes';
import { formatCode, hashSecret, newCode, newToken, parseCode, tokenFromHeader } from './secrets';
import { createTestDatabase } from './test-database';

const DEVICE = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function deviceId(number: number): string {
  return `3f2b8c1e-9a4d-4e6f-8b7a-${String(number).padStart(12, '0')}`;
}

function setup(vars: Partial<SyncBindings> = {}, turnstileOk = true) {
  const { db, rows } = createTestDatabase();
  const counters = new Map<unknown, DeviceCounter>();
  const env: SyncBindings = {
    DB: db,
    TURNSTILE_SECRET: 'secret',
    DEVICE_COUNTER: {
      idFromName: (name) => name,
      get: (id) => {
        const stored = new Map<string, unknown>();
        const counter =
          counters.get(id) ??
          new DeviceCounter({
            storage: {
              get: async <T>(key: string) => stored.get(key) as T | undefined, // test fake: values are DayCount
              put: async (key, value) => {
                stored.set(key, value);
              },
            },
          });
        counters.set(id, counter);
        return counter;
      },
    },
    ...vars,
  };
  const routes = createSyncRoutes(async () => Response.json({ success: turnstileOk }));

  function open(path: string, body?: unknown, device = DEVICE, ip = '203.0.113.7') {
    const headers = { 'X-Device-Id': device, 'X-Turnstile-Token': 't', 'CF-Connecting-IP': ip };
    return routes.request(path, { method: 'POST', headers, body: JSON.stringify(body) }, env);
  }
  function withToken(method: string, path: string, token: string) {
    return routes.request(path, { method, headers: { Authorization: `Bearer ${token}` } }, env);
  }
  return {
    rows,
    create: (device?: string, ip?: string) => open('/spaces', undefined, device, ip),
    join: (code: unknown, device?: string, ip?: string) => open('/devices', { code }, device, ip),
    replace: (token: string) => withToken('POST', '/code', token),
    disconnect: (token: string) => withToken('DELETE', '/device', token),
    request: (path: string, init: RequestInit) => routes.request(path, init, env),
  };
}

async function secrets(res: Response): Promise<{ code: string; token: string }> {
  const body: unknown = await res.json();
  if (!isRecord(body)) throw new Error('Expected an object');
  return { code: String(body.code), token: String(body.token) };
}

describe('codes and tokens', () => {
  it('makes a different 28-symbol code each time, grouped for reading', () => {
    const codes = new Set(Array.from({ length: 200 }, newCode));
    expect(codes.size).toBe(200);
    for (const code of codes) {
      expect(formatCode(code)).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(parseCode(formatCode(code))).toBe(code);
    }
  });

  it('forgives how a person types a code', () => {
    const code = `01${'A'.repeat(26)}`;
    expect(parseCode(` oL${'a'.repeat(2)} ${'a'.repeat(4)}-${'a'.repeat(20)}\n`)).toBe(code);
    expect(parseCode(code.slice(1))).toBeUndefined();
    expect(parseCode(`${code}A`)).toBeUndefined();
    expect(parseCode(`U${code.slice(1)}`)).toBeUndefined();
  });

  it('reads only well-formed bearer tokens', () => {
    const token = newToken();
    expect(tokenFromHeader(`Bearer ${token}`)).toBe(token);
    expect(tokenFromHeader(token)).toBeUndefined();
    expect(tokenFromHeader('Bearer nope')).toBeUndefined();
    expect(tokenFromHeader(undefined)).toBeUndefined();
  });

  it('hashes with SHA-256', async () => {
    expect(await hashSecret('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('sync spaces', () => {
  it('creates a space and lets a second device join it', async () => {
    const api = setup();
    const created = await api.create();
    expect(created.status).toBe(201);
    const { code } = await secrets(created);
    const joined = await api.join(code.toLowerCase(), deviceId(2));
    expect(joined.status).toBe(201);
    expect(api.rows('SELECT DISTINCT space_id FROM sync_devices')).toHaveLength(1);
    expect(api.rows('SELECT id FROM sync_devices')).toHaveLength(2);
  });

  it('stores hashes, never the code or the token', async () => {
    const api = setup();
    const { code, token } = await secrets(await api.create());
    const plainCode = parseCode(code) ?? '';
    const stored = JSON.stringify([
      api.rows('SELECT * FROM sync_spaces'),
      api.rows('SELECT * FROM sync_codes'),
      api.rows('SELECT * FROM sync_devices'),
    ]);
    expect(stored).not.toContain(plainCode);
    expect(stored).not.toContain(token);
    expect(stored).toContain(await hashSecret(plainCode));
    expect(stored).toContain(await hashSecret(token));
  });

  it('refuses a malformed code and an unknown one', async () => {
    const api = setup();
    expect((await api.join('nope')).status).toBe(400);
    expect((await api.join(undefined)).status).toBe(400);
    const unknown = await api.join(newCode());
    expect(unknown.status).toBe(404);
    expect(await unknown.json()).toEqual({ error: 'code_not_found' });
  });

  it('replaces the code: the old one stops working and other devices are disconnected', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    const other = await secrets(await api.create());

    const replaced = await api.replace(first.token);
    expect(replaced.status).toBe(200);
    const { code } = await secrets(replaced);

    expect((await api.join(first.code)).status).toBe(404);
    expect((await api.disconnect(second.token)).status).toBe(401);
    expect((await api.join(code, deviceId(2))).status).toBe(201);
    expect((await api.replace(first.token)).status).toBe(200);
    // Another space is not touched.
    expect((await api.join(other.code, deviceId(2))).status).toBe(201);
    expect((await api.disconnect(other.token)).status).toBe(204);
  });

  it('cancels the old access of a device that joins the same space again', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    const again = await secrets(await api.join(first.code, deviceId(2).toUpperCase()));
    expect((await api.disconnect(second.token)).status).toBe(401);
    expect(api.rows('SELECT id FROM sync_devices')).toHaveLength(2);
    // An unknown code changes nothing, and the same device can be in another space.
    expect((await api.join(newCode(), deviceId(2))).status).toBe(404);
    expect((await api.create(deviceId(2))).status).toBe(201);
    expect((await api.disconnect(again.token)).status).toBe(204);
    expect((await api.disconnect(first.token)).status).toBe(204);
  });

  it('changes nothing when a revoked device tries to replace the code', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    expect((await api.disconnect(second.token)).status).toBe(204);
    expect((await api.replace(second.token)).status).toBe(401);
    expect((await api.join(first.code, deviceId(3))).status).toBe(201);
    expect((await api.disconnect(first.token)).status).toBe(204);
  });

  it('keeps the space after its last device leaves, so the code still works', async () => {
    const api = setup();
    const { code, token } = await secrets(await api.create());
    expect((await api.disconnect(token)).status).toBe(204);
    expect((await api.disconnect(token)).status).toBe(401);
    expect((await api.join(code)).status).toBe(201);
  });

  it('asks for a token to replace the code or disconnect', async () => {
    const api = setup();
    expect((await api.request('/code', { method: 'POST' })).status).toBe(401);
    expect((await api.request('/device', { method: 'DELETE' })).status).toBe(401);
  });
});

describe('sync guard', () => {
  it('refuses a missing device ID and a failed bot check, and creates nothing', async () => {
    const api = setup({}, false);
    expect((await api.request('/spaces', { method: 'POST' })).status).toBe(400);
    expect((await api.create()).status).toBe(403);
    expect((await api.join(newCode())).status).toBe(403);
    expect(api.rows('SELECT id FROM sync_spaces')).toHaveLength(0);
  });

  it('limits each device to 3 new spaces and 10 joins a day by default', async () => {
    const api = setup();
    for (let i = 0; i < 3; i++) expect((await api.create()).status).toBe(201);
    expect((await api.create()).status).toBe(429);
    for (let i = 0; i < 10; i++) expect((await api.join(newCode())).status).toBe(404);
    expect((await api.join(newCode())).status).toBe(429);
    expect((await api.create(deviceId(1))).status).toBe(201);
  });

  it('limits each IP to 20 new spaces and 50 joins a day by default', async () => {
    const api = setup();
    for (let i = 0; i < 20; i++) expect((await api.create(deviceId(i))).status).toBe(201);
    expect((await api.create(deviceId(20))).status).toBe(429);
    for (let i = 0; i < 50; i++) {
      expect((await api.join(newCode(), deviceId(i))).status).toBe(404);
    }
    expect((await api.join(newCode(), deviceId(50))).status).toBe(429);
    expect((await api.create(deviceId(21), '198.51.100.1')).status).toBe(201);
  });

  it('does not charge the IP for a device that is over its own limit', async () => {
    const api = setup({ SYNC_CREATE_DEVICE_LIMIT: '1', SYNC_CREATE_IP_LIMIT: '2' });
    expect((await api.create()).status).toBe(201);
    expect((await api.create()).status).toBe(429);
    expect((await api.create(deviceId(1))).status).toBe(201);
  });

  it('does not charge the device when its network is over the limit', async () => {
    const api = setup({ SYNC_CREATE_DEVICE_LIMIT: '1', SYNC_CREATE_IP_LIMIT: '1' });
    expect((await api.create(deviceId(1))).status).toBe(201);
    expect((await api.create()).status).toBe(429);
    expect((await api.create(DEVICE, '198.51.100.1')).status).toBe(201);
  });

  it('does not use up an attempt for a malformed code', async () => {
    const api = setup({ SYNC_JOIN_DEVICE_LIMIT: '1' });
    const { code } = await secrets(await api.create());
    expect((await api.join(code.slice(1))).status).toBe(400);
    expect((await api.join(code)).status).toBe(201);
  });

  it('counts an IPv6 /64 network as one address', () => {
    expect(ipCounterName('203.0.113.7')).toBe('ip:203.0.113.7');
    const network = 'ip:2001:db8:0:1::/64';
    expect(ipCounterName('2001:db8:0:1:aaaa::1')).toBe(network);
    expect(ipCounterName('2001:0DB8:0000:0001:1:2:3:4')).toBe(network);
    expect(ipCounterName('2001:db8:0:2::1')).not.toBe(network);
    expect(ipCounterName('2001:db8::1')).toBe('ip:2001:db8:0:0::/64');
    expect(ipCounterName(undefined)).toBe('ip:unknown');
  });
});
