import { describe, expect, it } from 'vitest';
import { limitKeys, windowStart } from './limits';
import { createSyncRoutes, parseJoinBody, readBearer } from './routes';
import {
  encodeBase32,
  formatSyncCode,
  generateDeviceToken,
  generatePlainSyncCode,
  normalizeSyncCode,
  sha256Hex,
} from './secrets';
import type { DeviceAccess, NewDevice, NewSpace, SyncStore } from './store';

describe('sync codes', () => {
  it('has 26 characters of 128 random bits, shown in groups of 5', () => {
    const plain = generatePlainSyncCode(() => new Uint8Array(16).fill(255));
    expect(plain).toHaveLength(26);
    expect(formatSyncCode(plain)).toMatch(/^([0-9A-Z]{5}-){5}[0-9A-Z]$/);
    expect(generatePlainSyncCode()).not.toBe(generatePlainSyncCode());
  });

  it('encodes known bytes', () => {
    expect(encodeBase32(new Uint8Array([0, 0, 0, 0, 0]))).toBe('00000000');
    expect(encodeBase32(new Uint8Array([255]))).toBe('ZW');
  });

  it('reads what a person types, whatever the case, spacing and look-alike letters', () => {
    const plain = generatePlainSyncCode(() => new Uint8Array(16).fill(1));
    expect(normalizeSyncCode(formatSyncCode(plain).toLowerCase())).toBe(plain);
    expect(normalizeSyncCode(` ${formatSyncCode(plain)} `)).toBe(plain);
    expect(normalizeSyncCode('O'.repeat(26))).toBe('0'.repeat(26));
    expect(normalizeSyncCode('l'.repeat(26))).toBe('1'.repeat(26));
  });

  it('rejects text that cannot be a code', () => {
    expect(normalizeSyncCode('')).toBeNull();
    expect(normalizeSyncCode('ABC')).toBeNull();
    expect(normalizeSyncCode('U'.repeat(26))).toBeNull();
  });

  it('hashes to stable hex', async () => {
    expect(await sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('makes distinct URL-safe tokens', () => {
    const token = generateDeviceToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(token).not.toBe(generateDeviceToken());
  });
});

describe('request parsing', () => {
  it('reads join bodies and bearer headers', () => {
    expect(parseJoinBody({ code: '0'.repeat(26) })).toBe('0'.repeat(26));
    expect(parseJoinBody({ code: 'x' })).toBeNull();
    expect(parseJoinBody({})).toBeNull();
    expect(parseJoinBody(null)).toBeNull();
    expect(readBearer('Bearer abc')).toBe('abc');
    expect(readBearer('Basic abc')).toBeUndefined();
    expect(readBearer(undefined)).toBeUndefined();
  });

  it('keys limits by device and, when known, by IP', () => {
    expect(limitKeys('create', 'd1', undefined)).toHaveLength(1);
    expect(limitKeys('join', 'd1', '1.2.3.4').map((k) => k.key)).toEqual([
      'join:device:d1',
      'join:ip:1.2.3.4',
    ]);
    expect(windowStart(Date.parse('2026-12-24T10:59:59Z'))).toBe(
      Date.parse('2026-12-24T10:00:00Z'),
    );
  });
});

/** In-memory SyncStore with the same rules as the D1 one. */
function fakeStore(): SyncStore {
  const codes = new Map<string, string>(); // codeHash -> space
  const devices = new Map<string, { spaceId: string; deviceId: string; revoked: boolean }>();
  const hits = new Map<string, number>();
  const add = ({ spaceId, deviceId, tokenHash }: NewDevice) => {
    for (const d of devices.values()) {
      if (d.spaceId === spaceId && d.deviceId === deviceId) d.revoked = true;
    }
    devices.set(tokenHash, { spaceId, deviceId, revoked: false });
  };
  return {
    async createSpace({ codeHash, ...device }: NewSpace) {
      codes.set(codeHash, device.spaceId);
      add(device);
    },
    async findSpaceByCodeHash(hash) {
      return codes.get(hash);
    },
    async findSpaceByTokenHash(hash): Promise<DeviceAccess | undefined> {
      const d = devices.get(hash);
      return d && !d.revoked ? { spaceId: d.spaceId, deviceId: d.deviceId } : undefined;
    },
    async addDevice(device) {
      add(device);
    },
    async replaceCode(spaceId, newCodeHash, keepTokenHash) {
      for (const [hash, space] of codes) if (space === spaceId) codes.delete(hash);
      codes.set(newCodeHash, spaceId);
      for (const [hash, d] of devices)
        if (d.spaceId === spaceId && hash !== keepTokenHash) d.revoked = true;
    },
    async revokeDevice(hash) {
      const d = devices.get(hash);
      if (d) d.revoked = true;
    },
    async countHit(key, start) {
      const k = `${key}@${start}`;
      hits.set(k, (hits.get(k) ?? 0) + 1);
      return hits.get(k) ?? 0;
    },
  };
}

/** Reads a string field of a JSON reply; fails the test when it is missing. */
async function field(res: Response, key: string): Promise<string> {
  const body: unknown = await res.json();
  const value = typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined;
  if (typeof value !== 'string') throw new Error(`reply has no "${key}"`);
  return value;
}

/** A reply that holds both a code and a token, such as creating a space. */
async function codeAndToken(res: Response): Promise<{ code: string; token: string }> {
  const copy = res.clone();
  return { code: await field(res, 'code'), token: await field(copy, 'token') };
}

const DEVICE_A = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';
const DEVICE_B = '4a2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6c';
const okFetch: typeof fetch = async () => Response.json({ success: true });
const badFetch: typeof fetch = async () => Response.json({ success: false });

function setup(fetcher: typeof fetch = okFetch) {
  const store = fakeStore();
  const routes = createSyncRoutes({ fetcher, getStore: () => store, now: () => 0 });
  const env = { SYNC_DB: {}, TURNSTILE_SECRET: 's' };
  const call = (
    path: string,
    init: RequestInit & { device?: string; bearer?: string; ip?: string } = {},
  ) => {
    const { device = DEVICE_A, bearer, ip, ...rest } = init;
    const headers: Record<string, string> = {
      'X-Device-Id': device,
      'X-Turnstile-Token': 'tok',
      'Content-Type': 'application/json',
    };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    if (ip) headers['CF-Connecting-IP'] = ip;
    return routes.request(path, { method: 'POST', headers, ...rest }, env);
  };
  return { call };
}

describe('sync routes', () => {
  it('creates a space, then another device joins with the code', async () => {
    const { call } = setup();
    const created = await call('/spaces');
    expect(created.status).toBe(201);
    const { code, token } = await codeAndToken(created);
    expect(code).toMatch(/^([0-9A-Z]{5}-){5}[0-9A-Z]$/);

    const joined = await call('/join', {
      device: DEVICE_B,
      body: JSON.stringify({ code: code.toLowerCase() }),
    });
    expect(joined.status).toBe(201);
    const tokenB = await field(joined, 'token');
    expect(tokenB).not.toBe(token);
  });

  it('refuses an unknown code, a bad body, a bad device ID and a failed bot check', async () => {
    const { call } = setup();
    expect((await call('/join', { body: JSON.stringify({ code: '0'.repeat(26) }) })).status).toBe(
      404,
    );
    expect((await call('/join', { body: JSON.stringify({ code: 'nope' }) })).status).toBe(400);
    expect((await call('/spaces', { device: 'not-a-uuid' })).status).toBe(400);
    expect((await setup(badFetch).call('/spaces')).status).toBe(403);
  });

  it('limits creating spaces per device and per IP', async () => {
    const { call } = setup();
    for (let i = 0; i < 5; i++) expect((await call('/spaces')).status).toBe(201);
    expect((await call('/spaces')).status).toBe(429);

    const byIp = setup();
    for (let i = 0; i < 10; i++) {
      const device = `${i.toString(16).padStart(8, '0')}-9a4d-4e6f-8b7a-1c2d3e4f5a6b`;
      expect((await byIp.call('/spaces', { device, ip: '9.9.9.9' })).status).toBe(201);
    }
    expect((await byIp.call('/spaces', { ip: '9.9.9.9' })).status).toBe(429);
  });

  it('replacing the code kills the old code and the other devices, not the caller', async () => {
    const { call } = setup();
    const { code, token } = await codeAndToken(await call('/spaces'));
    const tokenB = await field(
      await call('/join', { device: DEVICE_B, body: JSON.stringify({ code }) }),
      'token',
    );

    const replaced = await call('/code/replace', { bearer: token });
    expect(replaced.status).toBe(200);
    const newCode = await field(replaced, 'code');
    expect(newCode).not.toBe(code);

    expect((await call('/join', { device: DEVICE_B, body: JSON.stringify({ code }) })).status).toBe(
      404,
    );
    expect(
      (await call('/join', { device: DEVICE_B, body: JSON.stringify({ code: newCode }) })).status,
    ).toBe(201);
    expect((await call('/code/replace', { bearer: tokenB })).status).toBe(401);
    expect((await call('/code/replace', { bearer: token })).status).toBe(200);
  });

  it('a disconnected device token stops working', async () => {
    const { call } = setup();
    const token = await field(await call('/spaces'), 'token');
    expect((await call('/disconnect', { bearer: token })).status).toBe(204);
    expect((await call('/disconnect', { bearer: token })).status).toBe(401);
    expect((await call('/code/replace', { bearer: token })).status).toBe(401);
  });

  it('rejoining from the same device revokes its older token', async () => {
    const { call } = setup();
    const { code, token } = await codeAndToken(await call('/spaces'));
    const again = await field(await call('/join', { body: JSON.stringify({ code }) }), 'token');
    expect((await call('/disconnect', { bearer: token })).status).toBe(401);
    expect((await call('/disconnect', { bearer: again })).status).toBe(204);
  });

  it('refuses requests without a token', async () => {
    const { call } = setup();
    expect((await call('/disconnect')).status).toBe(401);
    expect((await call('/code/replace', { bearer: 'made-up' })).status).toBe(401);
  });
});
