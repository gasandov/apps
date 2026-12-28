import { randomUUID } from 'node:crypto';
import { formatSyncCode } from '@apps/shared';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { createSyncClient, type SyncClient } from '@/lib/sync/client';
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
 * runtime, and the app's own client for them. After each test, checks that no code, token or ticket
 * can be seen anywhere.
 */
export function useSpaces(vars?: Readonly<Record<string, number>>) {
  const { server, worker, start } = createTestServer(vars);
  let url: URL;
  let secrets: string[];
  let logged: string[];
  let devices: Device[];

  beforeAll(async () => {
    url = await start();
  }, 60_000);
  afterAll(() => server.close());

  beforeEach(() => {
    [secrets, logged, devices] = [[], [], []];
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
    expect(secrets).not.toEqual([]);
    expect(seen.filter((text) => secrets.some((secret) => text.includes(secret)))).toEqual([]);
  });

  /** The app's client on a new device. The server takes any `botCheck` but an empty one. */
  function createClient({ botCheck = 'person' }: Readonly<{ botCheck?: string }> = {}): SyncClient {
    const deviceId = randomUUID();
    const client = createSyncClient({
      baseUrl: url.origin,
      getDeviceId: () => deviceId,
      getTurnstileToken: async () => botCheck,
    });
    const note = <Answer extends object>(answer: Answer): Answer => {
      const { code, token, ticket }: Partial<Record<string, unknown>> = { ...answer };
      const found = [code, token, ticket].filter((secret) => typeof secret === 'string');
      secrets.push(...found, ...(typeof code === 'string' ? [formatSyncCode(code)] : []));
      return answer;
    };
    return {
      createSpace: async () => note(await client.createSpace()),
      joinSpace: async (code) => note(await client.joinSpace(code)),
      replaceCode: async (token) => note(await client.replaceCode(token)),
      disconnect: client.disconnect,
      deleteSpace: client.deleteSpace,
      getTicket: async (token, signal, code) => {
        secrets.push(token, ...(code === undefined ? [] : [code]));
        return note(await client.getTicket(token, signal, code));
      },
    };
  }

  const address = () => url.origin;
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
    const client = createClient();
    const joined = await (code === undefined ? client.createSpace() : client.joinSpace(code));
    if ('error' in joined) throw new Error(`Not in a space: ${joined.error}`);
    const { token } = joined;
    const entry = await run(
      'SELECT id, space_id FROM sync_devices WHERE token_hash = ?',
      await hashSecret(token),
    );
    const name = String(entry.space_id);
    const device = new Device({
      getTicket: (signal = new AbortController().signal) => client.getTicket(token, signal),
      openSocket,
      ...options,
    });
    devices.push(device);
    await device.open();
    return Object.assign(device, {
      code: joined.code,
      /** Where the room is, for `evictDurableObject`. */
      room: { name },
      /** Its row in `sync_devices`. */
      entryId: String(entry.id),
      replaceCode: () => client.replaceCode(token),
      deleteSpace: () => client.deleteSpace(token),
      askTicket: () => client.getTicket(token, new AbortController().signal),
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

  return { worker, addDevice, createClient, address, openSocket, inspect, run, untilEqual };
}
