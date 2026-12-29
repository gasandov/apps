import { randomUUID } from 'node:crypto';
import { formatSyncCode } from '@apps/shared';
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vitest';
import { createSyncClient, type GoogleProof, type SyncClient } from '@/lib/sync/client';
import { socketUrl } from '@/sync/surroundings';
import { createMembershipStore } from '@/lib/sync/membership';
import { createGrant } from '../src/google/grants';
import { hashSecret, newToken } from '../src/sync/secrets';
import { createTestServer } from '../src/sync/test-server';
import { Device, type DeviceOptions, SYNCED, until } from './device';

type NewDevice = Pick<DeviceOptions, 'fill' | 'isKnown' | 'spaceId'> &
  Readonly<{
    /** The code of the space to join. Without one, it creates a space. */
    code?: string;
  }>;

type NewApp = Pick<DeviceOptions, 'fill'> & Readonly<{ client?: SyncClient }>;

/** Turns Google on. Nobody goes to it: `signIn` makes what comes back. */
export const GOOGLE_ON = {
  GOOGLE_CLIENT_ID: 'id',
  GOOGLE_CLIENT_SECRET: 'secret',
  BETTER_AUTH_SECRET: 'q7Vd2Zp9LxT4mWb8RkY3nHc6JsF1gUeA',
  API_ORIGIN: 'https://api.example',
  SITE_ORIGIN: 'https://recetas.example',
};

/**
 * Starts the server for the tests of a file: the real routes and the real room, in Cloudflare's
 * runtime, and the app's own client for them. After each test, checks that no code, token or ticket
 * can be seen anywhere.
 */
export function useSpaces(vars?: Readonly<Record<string, number | string>>) {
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
      hasGoogle: client.hasGoogle,
      enterWithGoogle: async (proof, leaving) => note(await client.enterWithGoogle(proof, leaving)),
      createWithGoogle: async (proof) => note(await client.createWithGoogle(proof)),
      linkGoogle: client.linkGoogle,
      unlinkGoogle: client.unlinkGoogle,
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
  /** A device with a place that the app keeps by itself (`membership.ts`). Open it once it has one. */
  function addApp({ fill, client = createClient() }: NewApp = {}) {
    const [kept, marks] = [new Map<string, string>(), new Map<string, string>()];
    const storageOf = (texts: Map<string, string>) => ({
      getItem: (key: string) => texts.get(key) ?? null,
      setItem: (key: string, value: string) => void texts.set(key, value),
      removeItem: async (key: string) => void texts.delete(key),
      watch: () => () => {},
    });
    /** Opens the app again, which only knows what it kept. */
    const readPlace = () =>
      createMembershipStore({
        client,
        storage: storageOf(kept),
        marks: storageOf(marks),
        newId: randomUUID,
      });
    const device = new Device({ getTicket: () => Promise.reject(new Error()), openSocket, fill });
    devices.push(device);
    const app = {
      device,
      client,
      membership: readPlace(),
      restart: () => {
        device.close();
        app.membership = readPlace();
      },
      /** Connects to its space of now. */
      async connect() {
        const place = app.membership.getState();
        if (place.status !== 'member') throw new Error(`Not in a space: ${place.status}`);
        device.close();
        device.access = place.access;
        await device.open();
      },
    };
    return app;
  }

  /** What the app has after someone signed in with the account. */
  async function signIn(account: string): Promise<GoogleProof> {
    const verifier = newToken();
    const { DB } = await worker.getEnv();
    const grant = await createGrant(DB, account, { challenge: await hashSecret(verifier) });
    if (grant === undefined) throw new Error('No grant');
    secrets.push(grant, verifier);
    return { grant, verifier };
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

  /** What the server logged in this test. */
  const readLogs = () => JSON.stringify(server.getLogs());

  return {
    worker,
    readLogs,
    addDevice,
    addApp,
    signIn,
    createClient,
    address,
    openSocket,
    inspect,
    run,
    untilEqual,
  };
}
