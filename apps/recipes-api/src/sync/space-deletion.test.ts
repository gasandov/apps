import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filesOf } from '../photos/bucket';
import { createTestBucket } from '../photos/test-bucket';
import { ACCESS_CHECK_MS } from './access-check';
import type { Database } from './database';
import { createSpaceDeletion, DELETION_KEY } from './space-deletion';
import { createTestDatabase } from './test-database';

const STEPS = ['get', 'setAlarm', 'put', 'D1', 'R2', 'deleteAll'] as const;
type Step = (typeof STEPS)[number];

const TABLES = [
  'sync_spaces',
  'sync_codes',
  'sync_devices',
  'sync_tickets',
  'google_links',
  'google_grants',
  'photos',
];

/** A room with something stored, and two spaces in the database, of which it has `mine`. */
async function setup() {
  const { db, rows } = createTestDatabase();
  await db.batch(
    ['mine', 'other'].flatMap((id) => [
      db.prepare('INSERT INTO sync_spaces (id, created_at) VALUES (?, 0)').bind(id),
      db.prepare('INSERT INTO sync_codes VALUES (?, ?, 0)').bind(`code ${id}`, id),
      db.prepare('INSERT INTO google_links VALUES (?, ?, 0)').bind(`account ${id}`, id),
      db
        .prepare('INSERT INTO google_grants VALUES (?, ?, ?, 0)')
        .bind(`grant ${id}`, `account ${id}`, `challenge ${id}`),
      db.prepare("INSERT INTO photos VALUES (?, 'photo', 1, 'stored', 0, '', 1)").bind(id),
      ...['a', 'b'].flatMap((device) => [
        db
          .prepare(
            `INSERT INTO sync_devices (id, space_id, device_id, token_hash, created_at)
             VALUES (?, ?, ?, ?, 0)`,
          )
          .bind(`${id} ${device}`, id, device, `token ${id} ${device}`),
        db
          .prepare("INSERT INTO sync_tickets VALUES (?, ?, 0, '', 1)")
          .bind(`${id} ${device}`, `ticket ${id} ${device}`),
      ]),
    ]),
  );
  const stored = new Map<string, unknown>([['recipes', 'Mole']]);
  const room: { alarm: number | null; failsAt?: Step; log: string[] } = { alarm: null, log: [] };
  /** Fails before the step does anything. */
  async function step(name: Step) {
    if (room.failsAt === name) throw new Error(`Failed at ${name}`);
    room.log.push(name);
  }
  const storage = {
    async get<T>(key: string) {
      await step('get');
      return stored.get(key) as T | undefined; // As the runtime, which can't check it either.
    },
    async put(key: string, value: string) {
      await step('put');
      stored.set(key, value);
    },
    getAlarm: async () => room.alarm,
    async setAlarm(time: number) {
      await step('setAlarm');
      room.alarm = time;
    },
    async deleteAll() {
      await step('deleteAll');
      stored.clear();
      room.alarm = null;
    },
  };
  const watched: Database = {
    ...db,
    async batch(statements) {
      await step('D1');
      return db.batch(statements);
    },
  };
  const { bucket: photos, files } = createTestBucket(() => step('R2'));
  for (const id of ['mine', 'other']) {
    await Promise.all(
      Object.values(filesOf(id, 'photo')).map((key) => photos.put(key, new Uint8Array())),
    );
  }
  const closeAll = vi.fn(() => void room.log.push('closeAll'));
  /** The room as it starts, or starts again without its memory. */
  const start = () => createSpaceDeletion(storage, watched, photos, closeAll);
  const left = () => TABLES.map((table) => rows(`SELECT * FROM ${table}`).length);
  return { start, stored, room, closeAll, left, rows, files };
}

const ONLY_THE_OTHER = [1, 1, 2, 2, 1, 1, 1];

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

it('notes it first, then lets nobody in, and deletes the note last', async () => {
  const { start, stored, room, left, files } = await setup();
  await start().run('mine');
  expect(room.log).toEqual(['get', 'setAlarm', 'put', 'closeAll', 'D1', 'R2', 'D1', 'deleteAll']);
  expect([...files]).toEqual(Object.values(filesOf('other', 'photo')));
  expect(left()).toEqual(ONLY_THE_OTHER);
  expect(stored).toEqual(new Map());
  expect(room.alarm).toBeNull();
});

describe.each(STEPS)('when it stops at %s', (failsAt) => {
  const isNoted = failsAt === 'D1' || failsAt === 'R2' || failsAt === 'deleteAll';

  it('has changed nothing, or lets nobody in and has an alarm', async () => {
    const { start, stored, room, closeAll, left } = await setup();
    room.failsAt = failsAt;
    await expect(start().run('mine')).rejects.toThrow(failsAt);
    room.failsAt = undefined;
    expect(stored.has('recipes')).toBe(true);
    expect(await start().hasStarted()).toBe(isNoted || failsAt === 'setAlarm');
    if (isNoted) {
      expect(room.alarm).not.toBeNull();
      expect(closeAll).toHaveBeenCalled();
    } else {
      expect(left()).toEqual(ONLY_THE_OTHER.map((count) => 2 * count));
      expect(closeAll).not.toHaveBeenCalled();
    }
  });

  it('ends when a device asks again, also after a restart', async () => {
    for (const isRestarted of [false, true]) {
      const { start, stored, room, left } = await setup();
      const first = start();
      room.failsAt = failsAt;
      await expect(first.run('mine')).rejects.toThrow(failsAt);
      room.failsAt = undefined;
      await (isRestarted ? start() : first).run('mine');
      expect(left()).toEqual(ONLY_THE_OTHER);
      expect(stored).toEqual(new Map());
      expect(room.alarm).toBeNull();
    }
  });

  it.runIf(isNoted)('ends by itself with the alarm, although nobody asks', async () => {
    const { start, stored, room, left } = await setup();
    room.failsAt = failsAt;
    await expect(start().run('mine')).rejects.toThrow(failsAt);
    const again = start();
    room.alarm = null; // It rings.
    room.log = [];
    expect(await again.goOn()).toBe(true);
    // One alarm, much later: neither the runtime nor the note bring it sooner.
    expect(room.log.filter((step) => step === 'setAlarm')).toHaveLength(1);
    expect(Number(room.alarm) - Date.now()).toBeGreaterThan(ACCESS_CHECK_MS - 60_000);
    room.failsAt = undefined;
    expect(await start().goOn()).toBe(true);
    expect(left()).toEqual(ONLY_THE_OTHER);
    expect(stored).toEqual(new Map());
  });
});

it('runs once for two devices that ask at the same time, and does nothing once done', async () => {
  const { start, room } = await setup();
  const deletion = start();
  await Promise.all([deletion.run('mine'), deletion.run('mine')]);
  await deletion.run('mine');
  expect(room.log.filter((step) => step === 'deleteAll')).toHaveLength(1);
  expect(await deletion.hasStarted()).toBe(true); // Still nobody may come in.
  // The same for one that asks once the room has started again.
  await start().run('mine');
  expect(room.alarm).toBeNull();
});

it('plans an alarm again if a noted deletion has none, without writing the note again', async () => {
  const { start, stored, room } = await setup();
  stored.set(DELETION_KEY, 'mine');
  room.failsAt = 'D1';
  await expect(start().run('mine')).rejects.toThrow('D1');
  expect(room.log).toEqual(['get', 'setAlarm', 'closeAll']);
  expect(room.alarm).not.toBeNull();
  // The same when a device only tries to connect, and nothing if the alarm is there.
  room.alarm = null;
  await start().keepAlarm();
  expect(room.alarm).not.toBeNull();
  room.log = [];
  await start().keepAlarm();
  expect(room.log).toEqual(['get']);
});

it('counts its rows once in the limit that all rooms share', async () => {
  const { start, rows, room } = await setup();
  const deletion = start();
  room.failsAt = 'deleteAll';
  await expect(deletion.run('mine')).rejects.toThrow('deleteAll');
  room.failsAt = undefined;
  await deletion.run('mine');
  expect(rows('SELECT reserved FROM sync_writes')).toEqual([{ reserved: 25 }]);
});

it('leaves the other alarms of the room alone', async () => {
  const { start } = await setup();
  expect(await start().goOn()).toBe(false);
  expect(await start().hasStarted()).toBe(false);
});
