import { formatSyncCode, parseSyncCode } from '@apps/shared';
import type { RoomSocket } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeviceCounter } from '../guard/device-counter';
import { isRecord } from '../guard/parse';
import {
  accessFor,
  admit,
  CLOSE,
  cutOff,
  cutOffRevoked,
  hasTooMany,
  MAX_CONNECTIONS,
  isLive,
  SYNC_DEVICE_HEADER,
  type SpaceRooms,
} from './connections';
import type { Database, Statement } from './database';
import { ipCounterName } from './guard';
import { createSyncRoutes, type SyncBindings } from './routes';
import { hashSecret, newCode, newToken, tokenFromHeader } from './secrets';
import { createTestDatabase } from './test-database';
import { DAILY_TICKETS, TICKET_TTL_MS } from './tickets';

const DEVICE = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function deviceId(number: number): string {
  return `3f2b8c1e-9a4d-4e6f-8b7a-${String(number).padStart(12, '0')}`;
}

interface Connection {
  readonly spaceId: string;
  readonly closedWith: () => number | undefined;
}

/**
 * Test only: rooms that keep fake sockets but use the real access checks. Node can't make a 101
 * response, so an opened connection answers 200. `beforeAccept` runs between ticket and room.
 */
function createTestRooms(db: Database) {
  const sockets = new Map<unknown, RoomSocket[]>();
  const connections: Connection[] = [];
  const hooks = {
    beforeAccept: async () => {},
    failCloses: 0,
    hangCloses: false,
    failDeletes: 0,
    beforeDelete: async () => {},
  };
  const rooms: SpaceRooms = {
    idFromName: (name) => name,
    get: (id) => {
      const inRoom = sockets.get(id) ?? [];
      sockets.set(id, inRoom);
      return {
        fetch: async (request) => {
          await hooks.beforeAccept();
          const syncDevice = request.headers.get(SYNC_DEVICE_HEADER) ?? '';
          let attachment: unknown = accessFor(syncDevice, 'client');
          let closed: number | undefined;
          const socket: RoomSocket = {
            readyState: 1,
            serializeAttachment: (value) => (attachment = value),
            deserializeAttachment: () => attachment,
            close: (code) => (closed = code),
          };
          inRoom.push(socket);
          const spaceId = new URL(request.url).pathname.slice(1);
          connections.push({ spaceId: String(id), closedWith: () => closed });
          const admitted = await admit(db, spaceId, socket, [...inRoom]);
          return new Response(null, { status: admitted ? 200 : 401 });
        },
        closeRevoked: async (spaceId) => {
          if (hooks.hangCloses) await new Promise(() => {});
          if (hooks.failCloses-- > 0) throw new Error('Room unavailable');
          await cutOffRevoked(db, spaceId, [...inRoom]);
        },
        deleteSpace: async (spaceId) => {
          await hooks.beforeDelete();
          if (hooks.failDeletes-- > 0) throw new Error('Room unavailable');
          await db.prepare('DELETE FROM sync_spaces WHERE id = ?').bind(spaceId).all();
        },
      };
    },
  };
  return { rooms, connections, hooks };
}

function setup(vars: Partial<SyncBindings> = {}, turnstileOk = true) {
  const { db, rows } = createTestDatabase();
  const { rooms, connections, hooks } = createTestRooms(db);
  const counters = new Map<unknown, DeviceCounter>();
  const env: SyncBindings = {
    DB: db,
    SYNC_SPACE: rooms,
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
  /** What the runtime was asked to finish also without the caller. */
  const kept: Promise<unknown>[] = [];
  const waitUntil = (work: Promise<unknown>) => void kept.push(work);
  const context = { waitUntil, passThroughOnException: () => {}, props: {} };
  const request = (path: string, init: RequestInit) => routes.request(path, init, env, context);

  function open(path: string, body?: unknown, device = DEVICE, ip = '203.0.113.7') {
    const headers = { 'X-Device-Id': device, 'X-Turnstile-Token': 't', 'CF-Connecting-IP': ip };
    return request(path, { method: 'POST', headers, body: JSON.stringify(body) });
  }
  function withToken(method: string, path: string, token: string) {
    return request(path, { method, headers: { Authorization: `Bearer ${token}` } });
  }
  async function ticket(token: string): Promise<string> {
    const body: unknown = await (await withToken('POST', '/ticket', token)).json();
    return isRecord(body) ? String(body.ticket) : '';
  }
  const connect = (used: string, query = '') =>
    request(`/ws?ticket=${used}${query}`, { headers: { Upgrade: 'websocket' } });
  /** Opens a connection and returns it, to see later whether it was closed. */
  async function online(token: string): Promise<Connection> {
    expect((await connect(await ticket(token))).status).toBe(200);
    const connection = connections.at(-1);
    if (!connection) throw new Error('Expected a connection');
    return connection;
  }
  return {
    rows,
    create: (device?: string, ip?: string) => open('/spaces', undefined, device, ip),
    join: (code: unknown, device?: string, ip?: string) => open('/devices', { code }, device, ip),
    replace: (token: string) => withToken('POST', '/code', token),
    disconnect: (token: string) => withToken('DELETE', '/device', token),
    deleteSpace: (token: string) => withToken('DELETE', '/space', token),
    askTicket: (token: string) => withToken('POST', '/ticket', token),
    ticket,
    connect,
    online,
    connections,
    hooks,
    kept,
    request,
  };
}

async function secrets(res: Response): Promise<{ code: string; token: string }> {
  const body: unknown = await res.json();
  if (!isRecord(body)) throw new Error('Expected an object');
  return { code: String(body.code), token: String(body.token) };
}

it('refuses with 503 to create or join while the counters give a bad answer', async () => {
  for (const answer of [Response.json({}), new Response('Internal error', { status: 500 })]) {
    const { create, join, rows } = setup({
      DEVICE_COUNTER: {
        idFromName: (name) => name,
        get: () => ({ fetch: async () => answer.clone() }),
      },
    });
    for (const response of [await create(), await join(formatSyncCode(newCode()))]) {
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'counter_unavailable' });
    }
    expect(rows('SELECT * FROM sync_spaces')).toEqual([]);
  }
});

describe('codes and tokens', () => {
  it('makes a different 28-symbol code each time, grouped for reading', () => {
    const codes = new Set(Array.from({ length: 200 }, newCode));
    expect(codes.size).toBe(200);
    for (const code of codes) {
      expect(formatSyncCode(code)).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(parseSyncCode(formatSyncCode(code))).toBe(code);
    }
  });

  it('forgives how a person types a code', () => {
    const code = `01${'A'.repeat(26)}`;
    expect(parseSyncCode(` oL${'a'.repeat(2)} ${'a'.repeat(4)}-${'a'.repeat(20)}\n`)).toBe(code);
    expect(parseSyncCode(code.slice(1))).toBeUndefined();
    expect(parseSyncCode(`${code}A`)).toBeUndefined();
    expect(parseSyncCode(`U${code.slice(1)}`)).toBeUndefined();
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
    const plainCode = parseSyncCode(code) ?? '';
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

describe('deleting a space', () => {
  const TABLES = ['sync_spaces', 'sync_codes', 'sync_devices', 'sync_tickets'];

  it('leaves nothing of it in the database, and everything of the others', async () => {
    const api = setup();
    const other = await secrets(await api.create(deviceId(3)));
    await api.ticket(other.token);
    const count = () => TABLES.map((table) => api.rows(`SELECT * FROM ${table}`));
    const before = count();
    const { code, token } = await secrets(await api.create());
    const second = await secrets(await api.join(code, deviceId(2)));
    for (const one of [token, second.token]) await api.ticket(one);
    await api.replace(token);
    await api.ticket(token);
    expect(count()).not.toEqual(before);

    expect((await api.deleteSpace(token)).status).toBe(204);
    expect(count()).toEqual(before);
    expect((await api.deleteSpace(token)).status).toBe(401);
    expect((await api.askTicket(token)).status).toBe(401);
    expect((await api.join(code, deviceId(2))).status).toBe(404);
    expect((await api.askTicket(other.token)).status).toBe(201);
  });

  it('asks for the token of a device that is in the space', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    await api.replace(first.token);
    for (const token of [second.token, newToken(), 'no token', '']) {
      const refused = await api.deleteSpace(token);
      expect(refused.status).toBe(401);
      expect(await refused.json()).toEqual({ error: 'invalid_token' });
    }
    expect(api.rows('SELECT * FROM sync_spaces')).toHaveLength(1);
    expect((await api.askTicket(first.token)).status).toBe(201);
  });

  it('goes on if the caller hangs up', async () => {
    const api = setup();
    const { token } = await secrets(await api.create());
    let goOn = () => {};
    const room = new Promise<void>((resolve) => (goOn = resolve));
    const asked = new Promise<void>((resolve) => {
      api.hooks.beforeDelete = () => (resolve(), room);
    });
    void api.deleteSpace(token); // Nobody waits for it.
    await asked;
    expect(api.kept).toHaveLength(1);
    goOn();
    await Promise.all(api.kept);
    expect(api.rows('SELECT * FROM sync_spaces')).toEqual([]);
  });

  it('asks a room that failed once more, and then says that it is not done', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const api = setup();
    const { token } = await secrets(await api.create());
    api.hooks.failDeletes = 2;
    const failed = await api.deleteSpace(token);
    expect(failed.status).toBe(503);
    expect(await failed.json()).toEqual({ error: 'not_finished' });
    api.hooks.failDeletes = 1;
    expect((await api.deleteSpace(token)).status).toBe(204);
    vi.restoreAllMocks();
  });
});

describe('sync tickets', () => {
  afterEach(() => vi.useRealTimers());

  it('opens one connection, in the room of the device’s own space', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const other = await secrets(await api.create(deviceId(2)));
    const own = await api.online(first.token);
    const [space] = api.rows(
      `SELECT space_id FROM sync_devices WHERE token_hash = '${await hashSecret(first.token)}'`,
    );
    expect(own.spaceId).toBe(space?.space_id);

    // Nothing in the request can name another room.
    const elsewhere = await api.online(other.token);
    const ticket = await api.ticket(first.token);
    const path = `/ws?ticket=${ticket}&space=${elsewhere.spaceId}&spaceId=${elsewhere.spaceId}`;
    const headers = { Upgrade: 'websocket', [SYNC_DEVICE_HEADER]: 'forged' };
    expect((await api.request(path, { headers })).status).toBe(200);
    expect(api.connections.at(-1)?.spaceId).toBe(own.spaceId);
  });

  it('refuses a used, unknown, malformed or missing ticket', async () => {
    const api = setup();
    const { token } = await secrets(await api.create());
    const ticket = await api.ticket(token);
    const both = await Promise.all([api.connect(ticket), api.connect(ticket)]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 401]);
    expect((await api.connect(ticket)).status).toBe(401);
    expect((await api.connect(newToken())).status).toBe(401);
    expect((await api.connect('nope')).status).toBe(401);
    // The device token is not a ticket.
    expect((await api.connect(token)).status).toBe(401);
    const headers = { Upgrade: 'websocket' };
    expect((await api.request('/ws', { headers })).status).toBe(401);
    expect(api.connections).toHaveLength(1);
  });

  it('refuses an expired ticket', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const api = setup();
    const { token } = await secrets(await api.create());
    const inTime = await api.ticket(token);
    vi.advanceTimersByTime(TICKET_TTL_MS - 1);
    expect((await api.connect(inTime)).status).toBe(200);
    const late = await api.ticket(token);
    vi.advanceTimersByTime(TICKET_TTL_MS);
    expect((await api.connect(late)).status).toBe(401);
    expect((await api.connect(await api.ticket(token))).status).toBe(200);
  });

  it('keeps one ticket per device: a tab whose ticket was replaced asks for another', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    const other = await api.ticket(second.token);
    const oneTab = await api.ticket(first.token);
    const anotherTab = await api.ticket(first.token);
    expect(api.rows('SELECT * FROM sync_tickets')).toHaveLength(2);
    expect((await api.connect(oneTab)).status).toBe(401);
    expect((await api.connect(anotherTab)).status).toBe(200);
    expect((await api.connect(await api.ticket(first.token))).status).toBe(200);
    // Another device's ticket is not touched.
    expect((await api.connect(other)).status).toBe(200);
  });

  it('limits the tickets of a device each day, without writing anything once it is over', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 23) });
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    for (let i = 0; i < DAILY_TICKETS; i++) await api.ticket(first.token);
    const before = api.rows('SELECT * FROM sync_tickets');
    const refused = await api.askTicket(first.token);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'daily_limit' });
    expect(api.rows('SELECT * FROM sync_tickets')).toEqual(before);
    expect((await api.askTicket(second.token)).status).toBe(201);
    vi.advanceTimersByTime(60 * 60_000);
    expect((await api.askTicket(first.token)).status).toBe(201);
  });

  it('says what time it is with the ticket, for devices whose clock is wrong', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    const api = setup();
    const { token } = await secrets(await api.create());
    expect(await (await api.askTicket(token)).json()).toEqual({
      ticket: expect.any(String),
      serverTime: 1_800_000_000_000,
      spaceCreatedAt: 1_800_000_000_000,
      google: 'none',
    });
  });

  it('says when the space was created, also to who joins later or after a new code', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    const api = setup();
    const first = await secrets(await api.create());
    vi.advanceTimersByTime(60_000);
    const second = await secrets(await api.join(first.code, deviceId(2)));
    await api.replace(first.token);
    for (const token of [first.token, (await secrets(await api.create(deviceId(3)))).token]) {
      const { serverTime, spaceCreatedAt } = await (await api.askTicket(token)).json();
      expect(serverTime - spaceCreatedAt).toBe(token === first.token ? 60_000 : 0);
    }
    expect((await api.askTicket(second.token)).status).toBe(401);
  });

  describe('with the code that the device keeps', () => {
    const ask = (api: ReturnType<typeof setup>, token: string, body: string) =>
      api.request('/ticket', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body,
      });
    const TICKET = {
      ticket: expect.any(String),
      serverTime: expect.any(Number),
      spaceCreatedAt: expect.any(Number),
      google: 'none',
    };

    it('says whether it is still the one of its space', async () => {
      const api = setup();
      const { code, token } = await secrets(await api.create());
      const check = async (sent: string) => {
        const reply = await ask(api, token, JSON.stringify({ code: sent }));
        expect(reply.status).toBe(201);
        return reply.json();
      };
      expect(await check(code)).toEqual({ ...TICKET, codeIsCurrent: true });
      expect(await check(code.toLowerCase())).toEqual({ ...TICKET, codeIsCurrent: true });
      await api.replace(token);
      expect(await check(code)).toEqual({ ...TICKET, codeIsCurrent: false });
    });

    it('says the same of the code of another space as of one that does not exist', async () => {
      const api = setup();
      const own = await secrets(await api.create());
      const other = await secrets(await api.create(deviceId(2)));
      for (const code of [other.code, newCode()]) {
        const reply = await ask(api, own.token, JSON.stringify({ code }));
        expect(await reply.json()).toEqual({ ...TICKET, codeIsCurrent: false });
      }
    });

    it.each(['', '{', 'null', '[]', '{}', '{"code":5}', '{"code":"ABC"}', '{"code":null}'])(
      'gives a ticket and nothing else if the body is %j',
      async (body) => {
        const api = setup();
        const { token } = await secrets(await api.create());
        const reply = await ask(api, token, body);
        expect(reply.status).toBe(201);
        expect(await reply.json()).toEqual(TICKET);
      },
    );

    it('says nothing of it to a removed device, or without a ticket', async () => {
      const api = setup();
      const { code, token } = await secrets(await api.create());
      for (let i = 0; i < DAILY_TICKETS; i++) await api.ticket(token);
      const limited = await ask(api, token, JSON.stringify({ code }));
      expect(await limited.json()).toEqual({ error: 'daily_limit' });
      await api.disconnect(token);
      const removed = await ask(api, token, JSON.stringify({ code }));
      expect(removed.status).toBe(401);
      expect(await removed.json()).toEqual({ error: 'invalid_token' });
    });
  });

  it('stores only the hash of a ticket', async () => {
    const api = setup();
    const { token } = await secrets(await api.create());
    const ticket = await api.ticket(token);
    const stored = JSON.stringify(api.rows('SELECT * FROM sync_tickets'));
    expect(stored).not.toContain(ticket);
    expect(stored).toContain(await hashSecret(ticket));
  });

  it('gives no ticket to a revoked device or without a token', async () => {
    const api = setup();
    const { token } = await secrets(await api.create());
    await api.disconnect(token);
    expect((await api.askTicket(token)).status).toBe(401);
    expect((await api.request('/ticket', { method: 'POST' })).status).toBe(401);
  });

  it('cancels the tickets of a device that loses access', async () => {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    const beforeRejoin = await api.ticket(second.token);
    const again = await secrets(await api.join(first.code, deviceId(2)));
    const beforeReplace = await api.ticket(again.token);
    await api.replace(first.token);
    const beforeLeave = await api.ticket(first.token);
    await api.disconnect(first.token);
    for (const ticket of [beforeRejoin, beforeReplace, beforeLeave]) {
      expect((await api.connect(ticket)).status).toBe(401);
    }
    // The entries went with the devices.
    expect(api.rows('SELECT * FROM sync_tickets')).toHaveLength(0);
    expect(api.connections).toHaveLength(0);
  });

  it('answers 426 to a plain request and keeps the ticket', async () => {
    const api = setup();
    const { token } = await secrets(await api.create());
    const ticket = await api.ticket(token);
    expect((await api.request(`/ws?ticket=${ticket}`, {})).status).toBe(426);
    expect((await api.connect(ticket)).status).toBe(200);
  });
});

describe('isLive', () => {
  const socket = (readyState: number, attachment: unknown): RoomSocket => ({
    readyState,
    serializeAttachment: () => {},
    deserializeAttachment: () => attachment,
    close: () => {},
  });

  it('is true only for an open connection that was not cut off', () => {
    expect(isLive(socket(1, accessFor('a', 'client')))).toBe(true);
    expect(isLive(socket(1, null))).toBe(true);
    expect(isLive(socket(1, { cutOff: true }))).toBe(false);
    expect(isLive(socket(2, accessFor('a', 'client')))).toBe(false);
    expect(isLive(socket(3, accessFor('a', 'client')))).toBe(false);
  });
});

describe('open connections', () => {
  async function threeDevices() {
    const api = setup();
    const first = await secrets(await api.create());
    const second = await secrets(await api.join(first.code, deviceId(2)));
    const stranger = await secrets(await api.create(deviceId(3)));
    return {
      api,
      first,
      second,
      sockets: {
        first: await api.online(first.token),
        second: await api.online(second.token),
        stranger: await api.online(stranger.token),
      },
    };
  }

  it('closes only the device that disconnects', async () => {
    const { api, second, sockets } = await threeDevices();
    const secondTab = await api.online(second.token);
    await api.disconnect(second.token);
    expect(sockets.second.closedWith()).toBe(CLOSE.revoked);
    expect(secondTab.closedWith()).toBe(CLOSE.revoked);
    expect(sockets.first.closedWith()).toBeUndefined();
    expect(sockets.stranger.closedWith()).toBeUndefined();
  });

  it('closes every device but the caller when the code is replaced', async () => {
    const { api, first, sockets } = await threeDevices();
    await api.replace(first.token);
    expect(sockets.second.closedWith()).toBe(CLOSE.revoked);
    expect(sockets.first.closedWith()).toBeUndefined();
    expect(sockets.stranger.closedWith()).toBeUndefined();
  });

  it('closes the old connection of a device that joins again', async () => {
    const { api, first, sockets } = await threeDevices();
    const again = await secrets(await api.join(first.code, deviceId(2)));
    expect(sockets.second.closedWith()).toBe(CLOSE.revoked);
    expect(sockets.first.closedWith()).toBeUndefined();
    expect(sockets.stranger.closedWith()).toBeUndefined();
    expect((await api.online(again.token)).closedWith()).toBeUndefined();
  });

  it('refuses a device revoked after its ticket was used but before the room let it in', async () => {
    const { api, second } = await threeDevices();
    const ticket = await api.ticket(second.token);
    api.hooks.beforeAccept = async () => {
      await api.disconnect(second.token);
    };
    expect((await api.connect(ticket)).status).toBe(401);
    expect(api.connections.at(-1)?.closedWith()).toBe(CLOSE.revoked);
  });

  it('replies with the new code or token even if the room never answers', async () => {
    const { api, first } = await threeDevices();
    api.hooks.hangCloses = true;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const afterTwoSeconds = async (reply: Response | Promise<Response>) => {
      await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
      await vi.advanceTimersByTimeAsync(2_000);
      return secrets(await reply);
    };
    const joined = await afterTwoSeconds(api.join(first.code, deviceId(2)));
    const replaced = await afterTwoSeconds(api.replace(first.token));
    vi.useRealTimers();
    log.mockRestore();
    expect(joined.token).toMatch(/^[0-9a-f]{64}$/);
    expect(parseSyncCode(replaced.code)).toBeDefined();
  });

  it('refuses a connection if the database does not answer in time', async () => {
    const closed: number[] = [];
    let attachment: unknown = accessFor('device', 'client');
    const socket: RoomSocket = {
      readyState: 1,
      serializeAttachment: (value) => (attachment = value),
      deserializeAttachment: () => attachment,
      close: (code) => closed.push(code),
    };
    const never: Statement = { bind: () => never, all: () => new Promise(() => {}) };
    const db: Database = { prepare: () => never, batch: () => new Promise(() => {}) };
    vi.useFakeTimers();
    const refused = expect(admit(db, 'space', socket, [socket])).rejects.toThrow('longer');
    await vi.advanceTimersByTimeAsync(5_000);
    await refused;
    vi.useRealTimers();
    expect(closed).toEqual([CLOSE.unchecked]);
    expect(isLive(socket)).toBe(false);
  });

  it('lets a device open some connections, not counting other devices or closed ones', () => {
    const connect = (device: string, readyState = 1): RoomSocket => {
      let attachment: unknown = accessFor(device, 'client');
      return {
        readyState,
        serializeAttachment: (value) => (attachment = value),
        deserializeAttachment: () => attachment,
        close: () => {},
      };
    };
    const sockets = [connect('b'), ...Array.from({ length: MAX_CONNECTIONS }, () => connect('a'))];
    expect(hasTooMany('a', sockets)).toBe(false);
    const last = connect('a');
    expect(hasTooMany('a', [...sockets, last])).toBe(true);
    cutOff(last, 'too_many');
    expect(hasTooMany('a', [...sockets, last])).toBe(false);
  });

  it('tries again if the room fails, and catches up on the next connection', async () => {
    const { api, first, second, sockets } = await threeDevices();
    api.hooks.failCloses = 1;
    await api.disconnect(second.token);
    expect(sockets.second.closedWith()).toBe(CLOSE.revoked);

    const third = await secrets(await api.join(first.code, deviceId(4)));
    const missed = await api.online(third.token);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    api.hooks.failCloses = 2;
    expect((await api.disconnect(third.token)).status).toBe(204);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(missed.closedWith()).toBeUndefined();
    await api.online(first.token);
    expect(missed.closedWith()).toBe(CLOSE.revoked);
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
