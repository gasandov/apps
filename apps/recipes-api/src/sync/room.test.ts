import { fileURLToPath } from 'node:url';
import { isRecord, SYNC_PING } from '@apps/shared';
import { createMergeableStore, type MergeableStore } from 'tinybase';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestHarness } from 'wrangler';
import { CLOSE, MAX_CONNECTIONS } from './connections';
import { MAX_WAITED_MS, REPLY_MS } from './reply-waits';
import { hashSecret, newToken } from './secrets';

const ROOM = { name: 'space' };

const server = createTestHarness({
  workers: [
    {
      // Like wrangler.jsonc, but without Workers AI, which would need an account.
      config: {
        name: 'recipes-api-test',
        main: fileURLToPath(new URL('./test-room.ts', import.meta.url)),
        compatibility_date: '2026-12-20',
        durable_objects: {
          bindings: [
            { name: 'DEVICE_COUNTER', class_name: 'DeviceCounter' },
            { name: 'SYNC_SPACE', class_name: 'TestRoom' },
          ],
        },
        migrations: [{ tag: 'v1', new_sqlite_classes: ['DeviceCounter', 'TestRoom'] }],
        d1_databases: [
          {
            binding: 'DB',
            database_name: 'test',
            database_id: 'test',
            migrations_dir: fileURLToPath(new URL('../../migrations', import.meta.url)),
          },
        ],
      },
    },
  ],
});

/** What can only be trusted in Cloudflare's own runtime, run locally: sleeping, pings and time. */
describe('sync room in the real runtime', () => {
  let url: URL;
  const worker = server.getWorker();

  beforeAll(async () => {
    ({ url } = await server.listen());
    await worker.applyD1Migrations('DB');
    const { DB } = await worker.getEnv();
    await DB.prepare(
      "INSERT INTO sync_spaces (id, created_at) VALUES ('space', 0), ('large', 0)",
    ).run();
  }, 60_000);
  afterAll(() => server.close());

  /** Adds a device to a space and returns its token. */
  async function addDevice(id: string, space = ROOM.name): Promise<string> {
    const token = newToken();
    const { DB } = await worker.getEnv();
    await DB.prepare(
      `INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at)
       VALUES (?, ?, ?, ?, 0)`,
    )
      .bind(id, space, id, await hashSecret(token))
      .run();
    return token;
  }

  /** Opens a connection. `messages` and `code` fill in as things arrive. */
  async function open(token: string) {
    const response = await fetch(new URL('/sync/ticket', url), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const body: unknown = await response.json();
    const address = new URL(`/sync/ws?ticket=${isRecord(body) ? body.ticket : ''}`, url);
    address.protocol = 'ws:';
    const socket = new WebSocket(address);
    const seen: { messages: unknown[]; code?: number } = { messages: [] };
    socket.addEventListener('message', ({ data }) => seen.messages.push(data));
    socket.addEventListener('close', ({ code }) => (seen.code = code));
    return { socket, seen };
  }

  /** `delay`: how long the device takes to answer each question of the room. */
  async function sync(token: string, store: MergeableStore, delay = 0) {
    const connection = await open(token);
    const { socket } = connection;
    if (delay) {
      const send = socket.send.bind(socket);
      socket.send = (data) => {
        const isAnswer = /^S?\n\["[^"]+",0,/.test(String(data));
        setTimeout(() => send(data), isAnswer ? delay : 0);
      };
    }
    const synchronizer = await createWsSynchronizer(store, socket, REPLY_MS / 1000);
    await synchronizer.startSync();
    return { ...connection, synchronizer };
  }

  async function ping({ socket, seen }: Awaited<ReturnType<typeof open>>): Promise<void> {
    const { length } = seen.messages;
    socket.send(SYNC_PING.request);
    await vi.waitFor(() => expect(seen.messages.slice(length)).toContain(SYNC_PING.reply));
  }

  it('gets the offline changes of a device whose answers take 1.3 seconds', async () => {
    const [slow, other] = [createMergeableStore(), createMergeableStore()];
    slow.setCell('recipes', 'r1', 'title', 'Mole').setValue('theme', 'dark');
    other.setCell('recipes', 'r2', 'title', 'Pozole');
    const fast = await sync(await addDevice('fast'), other);
    const { socket, seen } = await sync(await addDevice('slow'), slow, 1_300);
    await vi.waitFor(() => expect(other.getContent()).toEqual(slow.getContent()), 15_000);
    expect(other.getRowIds('recipes').sort()).toEqual(['r1', 'r2']);
    expect(seen.code).toBeUndefined();
    socket.close();
    fast.socket.close();
  }, 20_000);

  it('takes the first upload of a slow device in parts, while another device stays silent', async () => {
    const [slow, other] = [createMergeableStore(), createMergeableStore()];
    // About 800,000 characters, the size the app uses.
    const addPart = (part: number) =>
      slow.transaction(() => {
        for (let i = 0; i < 8; i++) slow.setCell('recipes', `p${part}-${i}`, 'c', 'x'.repeat(1e5));
      });
    const fast = await sync(await addDevice('receives', 'large'), other);
    const silent = await open(await addDevice('silent', 'large'));
    await vi.waitFor(() => expect(silent.seen.messages).not.toHaveLength(0));
    for (let i = 1; i <= 5; i++) silent.socket.send(`\n["q",2,[${i},0]]`);
    // The room asks for the first part, as it was there before connecting. The rest is sent to it.
    addPart(1);
    const { socket, seen, synchronizer } = await sync(
      await addDevice('uploads', 'large'),
      slow,
      1_300,
    );
    for (let part = 2; part <= 6; part++) {
      // Like the app: TinyBase doesn't send what changes while it is loading.
      await vi.waitFor(() => expect(synchronizer.getStatus()).toBe(0), 15_000);
      addPart(part);
    }
    await vi.waitFor(() => expect(other.getContent()).toEqual(slow.getContent()), 15_000);
    expect(other.getRowIds('recipes')).toHaveLength(48);
    expect([seen.code, fast.seen.code, silent.seen.code]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    [socket, fast.socket, silent.socket].forEach((open) => open.close());
  }, 20_000);

  it('answers pings while it sleeps, and still syncs after them', async () => {
    const [first, second] = [createMergeableStore(), createMergeableStore()];
    const a = await sync(await addDevice('a'), first);
    const b = await sync(await addDevice('b'), second);
    await vi.waitFor(() => expect(second.getContent()).toEqual(first.getContent()));
    // Each time it wakes up it asks both devices something. If their answers did not count, more
    // rounds than this allows would cut them off.
    for (let round = 0; round <= MAX_WAITED_MS / REPLY_MS; round++) {
      await worker.evictDurableObject('SYNC_SPACE', { ...ROOM, webSockets: 'hibernate' });
      await ping(a);
      first.setCell('recipes', 'r3', 'title', `Sopes ${round}`);
      await vi.waitFor(() =>
        expect(second.getCell('recipes', 'r3', 'title')).toBe(`Sopes ${round}`),
      );
    }
    expect([a.seen.code, b.seen.code]).toEqual([undefined, undefined]);
    a.socket.close();
    b.socket.close();
  });

  it('makes room for a new connection by closing those without a recent ping', async () => {
    const { SYNC_SPACE } = await worker.getEnv();
    const token = await addDevice('many');
    // One after another: a new ticket replaces the device's previous one.
    const openFully = async () => {
      const connection = await open(token);
      await vi.waitFor(() => expect(connection.seen.messages).not.toHaveLength(0));
      return connection;
    };
    const lost = await openFully();
    // The local runtime ends a connection it closes only if the other side ever sent something.
    lost.socket.send('\n["x",1,""]');
    const alive = [await openFully()];
    while (alive.length < MAX_CONNECTIONS - 1) alive.push(await openFully());
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await Promise.all(alive.map(ping));
    await SYNC_SPACE.get(SYNC_SPACE.idFromName(ROOM.name)).setClock(SYNC_PING.lostAfterMs - 1_000);
    const added = await openFully();
    await vi.waitFor(() => expect(lost.seen.code).toBe(CLOSE.unchecked));
    for (const connection of [...alive, added]) {
      await ping(connection);
      expect(connection.seen.code).toBeUndefined();
    }
  });
});
