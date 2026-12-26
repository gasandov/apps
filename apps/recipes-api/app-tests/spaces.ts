import { randomUUID } from 'node:crypto';
import { isRecord } from '@apps/shared';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import type { TicketAnswer } from '@/sync/access';
import { socketUrl } from '@/sync/surroundings';
import { hashSecret } from '../src/sync/secrets';
import { createTestServer } from '../src/sync/test-server';
import { Device, type DeviceOptions, SYNCED, until } from './device';

type NewDevice = Pick<DeviceOptions, 'fill' | 'isKnown'> &
  Readonly<{
    /** The code of the space to join. Without one, it creates a space. */
    code?: string;
  }>;

/**
 * Starts the server for the tests of a file: the real routes and the real room, in Cloudflare's
 * runtime. After each test, checks that no ticket can be seen anywhere.
 */
export function useSpaces(vars?: Readonly<Record<string, number>>) {
  const { server, worker, start } = createTestServer(vars);
  let url: URL;
  let tickets: string[];
  let logged: string[];
  let devices: Device[];

  beforeAll(async () => {
    url = await start();
  }, 60_000);
  afterAll(() => server.close());

  beforeEach(() => {
    [tickets, logged, devices] = [[], [], []];
    server.clearLogs();
    for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(' '));
      });
    }
  });
  afterEach(() => {
    devices.forEach((device) => device.close());
    vi.restoreAllMocks();
    const seen = [
      ...logged,
      JSON.stringify(server.getLogs()),
      ...devices.map(({ states, kept, store }) =>
        JSON.stringify([states, [...kept], store.getContent()]),
      ),
    ];
    expect(tickets).not.toEqual([]);
    expect(seen.filter((text) => tickets.some((ticket) => text.includes(ticket)))).toEqual([]);
  });

  /** Asks one of the sync routes for something. */
  async function call(path: string, init: RequestInit) {
    const response = await fetch(new URL(`/sync/${path}`, url), { method: 'POST', ...init });
    const body: unknown = await response.json().catch(() => undefined);
    return { status: response.status, body: isRecord(body) ? body : {} };
  }

  /** What the app's `SyncAccess` has to do with each answer of the route. */
  async function getTicket(token: string, signal?: AbortSignal): Promise<TicketAnswer> {
    const headers = { Authorization: `Bearer ${token}` };
    const { status, body } = await call('ticket', { headers, signal });
    if (status === 401 && body.error === 'invalid_token') return { error: 'revoked' };
    if (status === 429 && body.error === 'daily_limit') return { error: 'daily_limit' };
    const { ticket, serverTime } = body;
    if (typeof ticket !== 'string' || typeof serverTime !== 'number') throw new Error('No ticket');
    tickets.push(ticket);
    return { ticket, serverTime };
  }

  const openSocket = (ticket: string) => new WebSocket(socketUrl(url.origin, ticket, true));

  /** The database, to make happen what would take a whole day. */
  const run = async (query: string, ...values: unknown[]) => {
    const { DB } = await worker.getEnv();
    return DB.prepare(query)
      .bind(...values)
      .first();
  };

  /** Creates a space, or joins one, and opens the app. */
  async function addDevice({ code, ...options }: NewDevice = {}) {
    const { status, body } = await call(code === undefined ? 'spaces' : 'devices', {
      headers: { 'X-Device-Id': randomUUID(), 'X-Turnstile-Token': 'person' },
      ...(code === undefined ? {} : { body: JSON.stringify({ code }) }),
    });
    expect(status).toBe(201);
    const token = String(body.token);
    const entry = await run(
      'SELECT id, space_id FROM sync_devices WHERE token_hash = ?',
      await hashSecret(token),
    );
    const name = String(entry.space_id);
    const device = new Device({
      getTicket: (signal) => getTicket(token, signal),
      openSocket,
      ...options,
    });
    devices.push(device);
    await device.open();
    return Object.assign(device, {
      code: code ?? String(body.code),
      /** Where the room is, for `evictDurableObject`. */
      room: { name },
      /** Its row in `sync_devices`. */
      entryId: String(entry.id),
      /** Calls a route as this device. */
      call: (path: string, method = 'POST') =>
        call(path, { method, headers: { Authorization: `Bearer ${token}` } }),
    });
  }
  type Member = Awaited<ReturnType<typeof addDevice>>;

  /** Asks the test Worker (`test-room.ts`) for something. */
  const inspect = async (path: string, init?: RequestInit) =>
    (await fetch(new URL(`/test/${path}`, url), init)).text();

  /** Waits until these devices and their room have the same, and rest. */
  async function untilEqual(...members: readonly [Member, ...Member[]]): Promise<void> {
    await until(async () => {
      members.forEach(({ state }) => expect(state).toEqual(SYNCED));
      const hashes = await inspect(`hashes/${members[0].room.name}`);
      expect(members.map((member) => member.hashes)).toEqual(members.map(() => hashes));
    });
  }

  return { worker, addDevice, openSocket, inspect, run, untilEqual };
}
