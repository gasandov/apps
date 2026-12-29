import { SYNC_PING } from '@apps/shared';
import type { RoomContext, RoomSocket } from 'cloudflare:workers';
import { createMergeableStore, type MergeableStore } from 'tinybase';
import {
  createWsSynchronizer,
  type WebSocketTypes,
} from 'tinybase/synchronizers/synchronizer-ws-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSE, MAX_CONNECTIONS, SYNC_DEVICE_HEADER } from './connections';
import { MAX_HELD, MAX_WAITED_MS, REPLY_MS } from './reply-waits';
import { MAX_RECORD } from './room-limits';
import { SyncSpace } from './space';
import { MARK } from './stored-values';
import { createTestBucket } from '../photos/test-bucket';
import { createTestDatabase } from './test-database';
import { createTestStorage } from './test-storage';
import { CHUNK, reserveRows, SHARED_DAILY_ROWS } from './write-budget';

type Listener = (event: { data?: string; code?: number }) => void;

/** The two ends of a connection. The room gets `server`, and TinyBase's client gets `client`. */
class TestSocketPair {
  readonly 0: TestClient;
  readonly 1: RoomSocket & { send(message: string): void };

  constructor() {
    const client = new TestClient();
    let attachment: unknown;
    this[0] = client;
    this[1] = {
      get readyState() {
        return client.readyState;
      },
      serializeAttachment: (value) => (attachment = structuredClone(value)),
      deserializeAttachment: () => attachment,
      close: (code) => client.closed(code),
      send: (data) => void setTimeout(() => client.emit('message', { data })),
    };
  }
}

class TestClient {
  readonly OPEN = 1;
  readonly bufferedAmount = 0;
  readyState = 1;
  code: number | undefined;
  deliver: ((message: string) => void) | undefined;
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(event: string, listener: Listener): void {
    this.listeners.set(event, (this.listeners.get(event) ?? new Set()).add(listener));
  }
  removeEventListener(event: string, listener: Listener): void {
    this.listeners.get(event)?.delete(listener);
  }
  emit(event: string, data: Parameters<Listener>[0]): void {
    this.listeners.get(event)?.forEach((listener) => listener(data));
  }
  send(message: string): void {
    setTimeout(() => this.deliver?.(message));
  }
  close(): void {
    this.closed(1000);
  }
  closed(code: number): void {
    this.readyState = 3;
    this.code ??= code;
    this.emit('close', { code });
  }
}

/** Node refuses to make a response with status 101. */
class TestResponse extends Response {
  constructor(body?: BodyInit | null, init?: ResponseInit & { webSocket?: TestClient }) {
    super(body, init?.status === 101 ? {} : init);
    if (init?.status === 101) {
      Object.defineProperties(this, {
        status: { value: 101 },
        webSocket: { value: init.webSocket },
      });
    }
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

/**
 * The room as Cloudflare runs it, on TinyBase's real server and client. If an update of TinyBase no
 * longer asks about a whole message before it applies any of it, these tests fail.
 */
describe('sync room on the real TinyBase server', () => {
  beforeEach(() => {
    vi.stubGlobal('WebSocketPair', TestSocketPair);
    vi.stubGlobal('Response', TestResponse);
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function setup() {
    const { db, rows } = createTestDatabase();
    await db.batch([
      db.prepare("INSERT INTO sync_spaces (id, created_at) VALUES ('space', 0)"),
      ...['a', 'b'].map((id) =>
        db
          .prepare(
            `INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at)
             VALUES (?, 'space', ?, ?, 0)`,
          )
          .bind(id, id, id),
      ),
    ]);
    const { storage, state, run } = createTestStorage();
    /** What the room stores besides its tables. */
    const disk: { alarm: number | null; keys: Map<string, unknown> } = {
      alarm: null,
      keys: new Map(),
    };
    /** To make something happen in the middle of a call. */
    const hooks = { onGetAlarm: async () => {}, onPut: async () => {} };
    const abort = vi.fn();
    let room: SyncSpace;
    let keys = 0;
    /** When the runtime last answered a ping of each connection by itself. */
    const pinged = new Map<RoomSocket, Date>();
    let listSockets: RoomContext['getWebSockets'];

    const sockets: { socket: RoomSocket; tags: string[] }[] = [];

    /** Starts the room, or wakes it up: connections stay open. */
    async function start(): Promise<void> {
      let ready: Promise<unknown> = Promise.resolve();
      const ctx = {
        storage: {
          ...storage,
          getAlarm: async () => {
            const { alarm } = disk;
            await hooks.onGetAlarm();
            return alarm;
          },
          setAlarm: async (time: number) => void (disk.alarm = time),
          get: async <T>(key: string) => disk.keys.get(key) as T | undefined, // As the runtime.
          put: async (key: string, value: string) => {
            disk.keys.set(key, value);
            await hooks.onPut();
          },
          deleteAll: async () => {
            for (const { name } of run("SELECT name FROM sqlite_master WHERE type = 'table'")) {
              run(`DROP TABLE ${name}`);
            }
            disk.keys.clear();
            disk.alarm = null;
          },
        },
        getWebSockets: (tag?: string) =>
          sockets.filter(({ tags }) => !tag || tags.includes(tag)).map(({ socket }) => socket),
        getTags: (wanted: RoomSocket) =>
          sockets.find(({ socket }) => socket === wanted)?.tags ?? [],
        acceptWebSocket: (socket: RoomSocket, tags: string[]) =>
          void sockets.push({ socket, tags }),
        setWebSocketAutoResponse: () => {},
        getWebSocketAutoResponseTimestamp: (socket: RoomSocket) => pinged.get(socket) ?? null,
        abort,
        blockConcurrencyWhile: <T>(action: () => Promise<T>) => {
          const done = action();
          ready = done;
          return done;
        },
      } satisfies RoomContext & Record<string, unknown>;
      listSockets = ctx.getWebSockets;
      room = new SyncSpace(ctx, { DB: db, PHOTOS: createTestBucket().bucket });
      await ready;
    }
    await start();

    async function connect(device: string): Promise<TestClient> {
      const response = await room.fetch(
        new Request('https://sync/space', {
          headers: {
            Upgrade: 'websocket',
            'Sec-WebSocket-Key': `key ${++keys}`,
            [SYNC_DEVICE_HEADER]: device,
          },
        }),
      );
      const client = 'webSocket' in response ? response.webSocket : undefined;
      if (!(client instanceof TestClient)) throw new Error(`Refused with ${response.status}`);
      const [server] = listSockets(`key ${keys}`);
      client.deliver = (message) => {
        if (server) void room.webSocketMessage(server, message);
      };
      return client;
    }

    async function sync(device: string, store: MergeableStore): Promise<TestClient> {
      const client = await connect(device);
      // The parts of a WebSocket that TinyBase's client uses.
      const socket = client as unknown as WebSocketTypes;
      await (await createWsSynchronizer(store, socket, 0.05)).startSync();
      await settle();
      return client;
    }

    /** Sends one cell without TinyBase's client, which would refuse to. */
    async function sendRaw(value: string): Promise<TestClient> {
      const client = await connect('b');
      const [tables] = createMergeableStore().setCell('t', 'r', 'c', 'x').getMergeableTableDiff({});
      client.send(`\n${JSON.stringify(['id', 3, [[tables], [{}], 1]]).replace('"x"', value)}`);
      await settle();
      return client;
    }
    /** Has the runtime answer a ping of the connection opened last. */
    function ping(): void {
      const [server] = listSockets(`key ${keys}`);
      if (server) pinged.set(server, new Date());
    }
    const deleteSpace = () => room.deleteSpace('space');
    return {
      ...{ db, rows, state, run, abort, start, connect, sync, sendRaw, ping },
      ...{ disk, hooks, deleteSpace },
    };
  }

  describe('when the space is deleted', () => {
    const TABLES = "SELECT name FROM sqlite_master WHERE type = 'table'";

    it('does not save the change that was waiting for it', async () => {
      const { hooks, sync, deleteSpace, abort, run } = await setup();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const store = createMergeableStore();
      const client = await sync('a', store);
      // A change that arrives while it is noted. No timer runs until the deletion is over.
      const { deliver } = client;
      const held: string[] = [];
      client.deliver = (message) => void held.push(message);
      store.setCell('recipes', 'r', 'title', 'Mole');
      await settle();
      expect(held).not.toEqual([]);
      const plan = vi.spyOn(globalThis, 'setTimeout');
      hooks.onPut = async () => {
        for (const message of held) deliver?.(message);
        for (let turn = 0; turn < 500; turn++) await Promise.resolve();
      };
      await deleteSpace();
      expect(plan.mock.calls.filter(([, ms]) => ms === undefined)).not.toEqual([]); // The save.
      expect(run(TABLES)).toEqual([]);
      await settle();
      expect(run(TABLES)).toEqual([]);
      expect(abort).not.toHaveBeenCalled(); // It would, after a save without its table.
    });

    it('plans the alarm again if it was lost, when a device comes', async () => {
      const { hooks, connect, start, disk } = await setup();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      disk.keys.set('deleting', 'space');
      await start();
      hooks.onGetAlarm = () => Promise.reject(new Error('storage'));
      expect((await connect('a')).code).toBe(CLOSE.space_deleted); // It is told, whatever happens.
      hooks.onGetAlarm = async () => {};
      expect((await connect('a')).code).toBe(CLOSE.space_deleted);
      expect(disk.alarm).not.toBeNull();
    });

    it('plans no access check for a device that was let in just before', async () => {
      const { hooks, connect, deleteSpace, disk } = await setup();
      let isFirst = true;
      hooks.onGetAlarm = async () => {
        if (!isFirst) return;
        isFirst = false;
        await deleteSpace();
      };
      const client = await connect('a');
      expect(client.code).toBe(CLOSE.space_deleted);
      expect(disk).toEqual({ alarm: null, keys: new Map() });
    });
  });

  it('takes the time stamps of 1970 that sample recipes have, and keeps newer changes', async () => {
    const { start, sync, abort } = await setup();
    const id = 'sample-red-rice';
    const withSample = (time: number) => {
      const sample = createMergeableStore('samples', () => time);
      sample.setRow('recipes', id, { title: 'Arroz rojo', notes: '', prepMinutes: null });
      return createMergeableStore().merge(sample);
    };
    const [first, second, third] = [withSample(1), withSample(1), createMergeableStore()];
    const a = await sync('a', first);
    first.setCell('recipes', id, 'title', 'Mi arroz');
    await sync('b', second);
    expect(second.getContent()).toEqual(first.getContent());
    a.close();
    await start();
    await sync('a', third);
    expect(third.getMergeableContent()).toEqual(first.getMergeableContent());
    expect(third.getRow('recipes', id)).toEqual({
      title: 'Mi arroz',
      notes: '',
      prepMinutes: null,
    });
    expect(abort).not.toHaveBeenCalled();
  });

  it('syncs two devices, saves, and loads the same after a restart', async () => {
    const { start, sync, abort } = await setup();
    const [first, second, third] = [1, 2, 3].map(() => createMergeableStore());
    first?.setRow('recipes', 'r1', { title: 'Mole', tags: ['cena', { a: 1 }] });
    if (!first || !second || !third) throw new Error('No stores');
    const a = await sync('a', first);
    await sync('b', second);
    second.setCell('recipes', 'r1', 'title', 'Mole negro').setValue('theme', 'dark');
    await settle();
    expect(first.getContent()).toEqual(second.getContent());
    a.close();
    await start();
    await sync('a', third);
    expect(third.getMergeableContentHashes()).toEqual(first.getMergeableContentHashes());
    expect(third.getCell('recipes', 'r1', 'title')).toBe('Mole negro');
    expect(abort).not.toHaveBeenCalled();
  });

  it.each(['sent at once', 'asked for by the room'])(
    'applies nothing of a change that does not fit, %s, and closes only its sender',
    async (way) => {
      const { sync, state, abort } = await setup();
      const [honest, sender] = [createMergeableStore(), createMergeableStore()];
      honest.setCell('t', 'ok', 'c', 1);
      const a = await sync('a', honest);
      const change = () =>
        sender.transaction(() => {
          sender.setCell('t', 'small', 'c', 'x').setCell('t', 'big', 'c', 'x'.repeat(MAX_RECORD));
        });
      if (way === 'asked for by the room') change();
      const b = await sync('b', sender);
      const { written } = state;
      if (way === 'sent at once') change();
      await settle();
      expect(b.code).toBe(CLOSE.too_large);
      expect(sender.getRowIds('t')).toContain('big');
      expect(honest.getRowIds('t')).toEqual(['ok']);
      honest.setCell('t', 'ok', 'c', 2);
      await settle();
      expect(state.written).toBe(written + 1);
      expect(a.code).toBeUndefined();
      expect(abort).not.toHaveBeenCalled();
    },
  );

  it.each([`"${MARK}\\"${MARK}x\\""`, `"${MARK}{bad"`, `"\\ufffd5"`])(
    'refuses %s and keeps what the others stored',
    async (value) => {
      const { start, sync, sendRaw } = await setup();
      const [first, second] = [createMergeableStore(), createMergeableStore()];
      for (let i = 0; i < 100; i++) first.setCell('recipes', `r${i}`, 'title', 'Mole');
      const a = await sync('a', first);
      expect((await sendRaw(value)).code).toBe(CLOSE.invalid);
      expect(a.code).toBeUndefined();
      await start();
      await sync('a', second);
      expect(second.getContent()).toEqual(first.getContent());
    },
  );

  it('reserves rows once for many edits, and closes the sender when none are left', async () => {
    const { db, rows, sync } = await setup();
    const store = createMergeableStore();
    const a = await sync('a', store);
    store.setCell('t', 'r', 'c', 1);
    await settle();
    store.setCell('t', 'r', 'c', 2);
    await settle();
    expect(rows('SELECT reserved FROM sync_writes')).toEqual([{ reserved: CHUNK + 1 }]); // An alarm.
    await reserveRows(db, new Date().toISOString().slice(0, 10), SHARED_DAILY_ROWS - CHUNK - 1);
    for (let i = 0; i < CHUNK && a.code === undefined; i++) {
      store.setCell('t', 'r', 'c', `new ${i}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(a.code).toBe(CLOSE.daily_rows);
  });

  it('closes the newest connection of a device that has too many', async () => {
    const { connect } = await setup();
    const open: TestClient[] = [];
    for (let i = 0; i < MAX_CONNECTIONS; i++) open.push(await connect('a'));
    expect((await connect('a')).code).toBe(CLOSE.too_many);
    expect(open.every(({ code }) => code === undefined)).toBe(true);
    open[0]?.close();
    expect((await connect('a')).code).toBeUndefined();
  });

  describe('when a device that has too many connects again', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }));
    const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

    it('closes those that were silent too long, also if they never sent a ping', async () => {
      const { connect, ping } = await setup();
      const other = await connect('b');
      const neverPinged = await connect('a');
      const stoppedPinging = await connect('a');
      ping();
      const talks = await connect('a');
      later(SYNC_PING.lostAfterMs + 1);
      talks.send('\n["x",1,""]');
      await settle();
      for (let i = 3; i < MAX_CONNECTIONS; i++) await connect('a');
      expect((await connect('a')).code).toBeUndefined();
      expect([neverPinged.code, stoppedPinging.code]).toEqual([CLOSE.unchecked, CLOSE.unchecked]);
      expect(talks.code).toBeUndefined();
      expect(other.code).toBeUndefined();
    });

    it('closes none that sent a ping in time, and refuses the new one', async () => {
      const { connect, ping } = await setup();
      const open: TestClient[] = [];
      for (let i = 0; i < MAX_CONNECTIONS; i++) {
        open.push(await connect('a'));
        // Opened long ago, but its last ping is recent.
        later(SYNC_PING.lostAfterMs);
        ping();
        later(-SYNC_PING.lostAfterMs);
      }
      later(2 * SYNC_PING.lostAfterMs);
      expect((await connect('a')).code).toBe(CLOSE.too_many);
      expect(open.every(({ code }) => code === undefined)).toBe(true);
    });

    it('leaves silent connections alone while there is room', async () => {
      const { connect } = await setup();
      const silent = await connect('a');
      later(SYNC_PING.lostAfterMs * 10);
      expect((await connect('a')).code).toBeUndefined();
      expect(silent.code).toBeUndefined();
    });
  });

  it('cuts off a connection that never answers, and goes on with the others', async () => {
    const { connect, sync } = await setup();
    const store = createMergeableStore();
    const honest = await sync('a', store);
    const silent = await connect('b');
    for (let i = 0; i < MAX_WAITED_MS / REPLY_MS; i++) silent.send(`\n["q${i}",2,[${i + 1},0]]`);
    await settle();
    expect(silent.code).toBeUndefined();
    silent.send('\n["last",2,[99,0]]');
    await settle();
    expect(silent.code).toBe(CLOSE.unchecked);
    const other = createMergeableStore();
    await sync('b', other);
    store.setCell('t', 'r', 'c', 1);
    await settle();
    expect(other.getContent()).toEqual(store.getContent());
    expect(honest.code).toBeUndefined();
  });

  it('does not charge a sleeping device for the answers another one never gives', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { connect, start, sync } = await setup();
    const store = createMergeableStore();
    const joining = sync('a', store);
    await vi.advanceTimersByTimeAsync(1_000);
    const honest = await joining;
    let asked = 0;
    honest.addEventListener('message', ({ data }) => {
      if (/^S?\n\["[^"]+",1,/.test(data ?? '')) asked++;
    });
    await start();
    await vi.advanceTimersByTimeAsync(1_000);
    for (let round = 0; round < 3; round++) {
      const silent = await connect('b');
      for (let i = 1; i <= MAX_WAITED_MS / REPLY_MS; i++) silent.send(`\n["q",2,[${i},0]]`);
      await vi.advanceTimersByTimeAsync(REPLY_MS + 1_000);
    }
    expect(asked).toBe(1);
    expect(honest.code).toBeUndefined();
  });

  it.each(['[ "q",0,', '["\\u0071",0,', '["q",0.0,', '[null,0,'])(
    'refuses a message that starts with %s, which TinyBase would understand',
    async (start) => {
      const { connect } = await setup();
      const device = await connect('b');
      device.send(`S\n${start}[1,1]]`);
      await settle();
      expect(device.code).toBe(CLOSE.invalid);
    },
  );

  it.each([
    ['30.5 seconds later', REPLY_MS + 500],
    ['never', Infinity],
  ])('closes a connection that answers %s, so that it tries again', async (_when, delay) => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { connect, sync } = await setup();
    const store = createMergeableStore();
    const joining = sync('a', store);
    await vi.advanceTimersByTimeAsync(1_000);
    const honest = await joining;
    const late = await connect('b');
    late.addEventListener('message', ({ data = '' }) => {
      const [, id] = /^S\n\["([^"]+)",4,/.exec(data) ?? [];
      if (id && delay < Infinity) {
        const tables = [{ t: [{ r: [{ c: ['x', 'Nzzzzzzzzzzzzzzz'] }] }] }];
        setTimeout(() => late.send(`S\n${JSON.stringify([id, 0, [tables, {}]])}`), delay);
      }
    });
    late.send('\n["q",2,[1,0]]');
    await vi.advanceTimersByTimeAsync(REPLY_MS - 1_000);
    expect(late.code).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(late.code).toBe(CLOSE.unchecked);
    expect(store.getTables()).toEqual({});
    expect(honest.code).toBeUndefined();
  });

  it('leaves a sleeping device alone that does not answer when the room wakes up', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const { connect, start } = await setup();
    const asleep = await connect('a');
    await start();
    await vi.advanceTimersByTimeAsync(REPLY_MS + 1_000);
    (await connect('b')).send('\n["q",1,""]');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(asleep.code).toBeUndefined();
  });

  describe('when a device leaves pulls unfinished', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }));
    const TEXT = 'x'.repeat(100_000);
    const PER_ANSWER = MAX_HELD * 0.375;

    /** Starts a pull and gives long answers to its first `answers` questions, then none. */
    async function pullFrom(client: TestClient, answers: number): Promise<string[]> {
      const questions: string[] = [];
      client.addEventListener('message', ({ data = '' }) => {
        const [, id, type] = /^S\n\["([^"]+)",([4-7]),/.exec(data) ?? [];
        if (!id || !type || questions.push(type) > answers) return;
        const rows = Array.from({ length: PER_ANSWER / TEXT.length }, (_, i) => [
          `r${type}-${i}`,
          [{ c: [TEXT, 'Nzzzzzzzzzzzzzzz'] }],
        ]);
        const tables = [{ t: [Object.fromEntries(rows)] }];
        // The hashes of what differs make the room ask the next, more detailed question.
        const differs = { 4: { t: 1 }, 5: { t: { mine: 1 } } }[type];
        client.send(`S\n${JSON.stringify([id, 0, differs ? [tables, differs] : tables])}`);
      });
      client.send('\n["q",2,[1,1]]');
      await vi.advanceTimersByTimeAsync(1_000);
      return questions;
    }

    /** A room that has something in the table the device answers about, so it asks about its rows. */
    async function withTable() {
      const made = await setup();
      const joining = made.sync('a', createMergeableStore().setCell('t', 'mine', 'c', 1));
      await vi.advanceTimersByTimeAsync(1_000);
      return { ...made, honest: await joining };
    }

    it('counts all the answers of a pull', async () => {
      const { connect, honest } = await withTable();
      const device = await connect('b');
      expect(await pullFrom(device, 2)).toEqual(['4', '5', '6']);
      expect(device.code).toBeUndefined();
      const greedy = await connect('b');
      await vi.advanceTimersByTimeAsync(REPLY_MS);
      expect(await pullFrom(greedy, 3)).toEqual(['4', '5', '6']);
      expect(greedy.code).toBe(CLOSE.message_too_large);
      expect(honest.code).toBeUndefined();
    });

    it.each(['the same device', 'another one'])(
      'counts them also if a message of %s waits together with an answer',
      async (sender) => {
        vi.setSystemTime('2030-01-01T23:59:50Z');
        const { connect } = await withTable();
        const greedy = await connect('b');
        const other = sender === 'another one' ? await connect('b') : greedy;
        let answers = 0;
        greedy.send = (message) => {
          setTimeout(() => {
            const together = message.startsWith('S') && ++answers === 2;
            // On a new day, both messages wait until the room has reserved rows.
            if (together) vi.setSystemTime('2030-01-02T00:00:00Z');
            greedy.deliver?.(message);
            if (together) other.deliver?.('\n["x",1,""]');
          });
        };
        await pullFrom(greedy, 3);
        expect(greedy.code).toBe(CLOSE.message_too_large);
      },
    );

    it('counts tiny cells for more than their text', async () => {
      const { connect } = await withTable();
      const cells = Object.fromEntries(Array.from({ length: 90_000 }, (_, i) => [i, [1]]));
      const codes: (number | undefined)[] = [];
      for (let i = 0; i < 2; i++) {
        const device = await connect('b');
        device.addEventListener('message', ({ data = '' }) => {
          const [, id] = /^S\n\["([^"]+)",4,/.exec(data) ?? [];
          const answer = [[{ t: [{ r: [cells] }] }], { t: 1 }];
          if (id) device.send(`S\n${JSON.stringify([id, 0, answer])}`);
        });
        device.send('\n["q",2,[1,1]]');
        await vi.advanceTimersByTimeAsync(1_000);
        codes.push(device.code);
      }
      expect(codes).toEqual([undefined, CLOSE.unchecked]);
    });

    it('still counts what closed connections left, until the room stops waiting', async () => {
      const { connect, honest } = await withTable();
      for (let i = 0; i < 2; i++) {
        const device = await connect('b');
        expect(await pullFrom(device, 1)).toEqual(['4', '5']);
        device.close();
      }
      const third = await connect('b');
      expect(await pullFrom(third, 1)).toEqual(['4']);
      expect(third.code).toBe(CLOSE.unchecked);
      await vi.advanceTimersByTimeAsync(REPLY_MS);
      const later = await connect('b');
      expect(await pullFrom(later, 1)).toEqual(['4', '5']);
      expect(later.code).toBeUndefined();
      expect(honest.code).toBeUndefined();
    });
  });

  it('refuses a message with an invalid time, which reaches nobody', async () => {
    const { sync, connect, state } = await setup();
    const store = createMergeableStore();
    const honest = await sync('a', store);
    const sender = await connect('b');
    const { written } = state;
    sender.send('\n["id",3,[[{"t":[{"r":[{"c":["x","bad"]}]}]}],[{}],1]]');
    await settle();
    expect(sender.code).toBe(1007);
    expect(store.getContent()).toEqual([{}, {}]);
    expect(state.written).toBe(written);
    expect(honest.code).toBeUndefined();
  });
});
