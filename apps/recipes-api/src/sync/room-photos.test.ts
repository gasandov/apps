import { createMergeableStore, type MergeableStore } from 'tinybase';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETED_AT_ONCE, filesOf } from '../photos/bucket';
import { cleanUpPhotos } from '../photos/cleanup';
import {
  confirmUpload,
  forgetLeaving,
  forgetStored,
  keepLeaving,
  markLeaving,
  reserveUpload,
} from '../photos/ledger';
import { DAILY_LOOKS, LOOK_EVERY_MS, LOST_AFTER_MS } from '../photos/limits';
import { createTestBucket } from '../photos/test-bucket';
import type { Database } from './database';
import {
  createRoomPhotos,
  mayFreePhotos,
  MOST_BATCHES,
  PHOTOS_KEY,
  readPhotoRows,
} from './room-photos';
import { createRoomRecords, type RoomRecords } from './room-records';
import { createTestDatabase } from './test-database';
import { createTestStorage } from './test-storage';

/** What the room deletes from R2, with its real records and the real tables of D1. */

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const START = Date.UTC(2027, 0, 1);
const MB = 1_000_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: START });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const MINE_A = { spaceId: 'mine', photoId: 'a' };
const wait = (ms: number) => void vi.setSystemTime(Date.now() + ms);

async function setup() {
  const { db: tables, rows } = createTestDatabase();
  for (const id of ['mine', 'other']) {
    await tables.batch([
      tables.prepare('INSERT INTO sync_spaces (id, created_at) VALUES (?, 0)').bind(id),
      tables
        .prepare(
          'INSERT INTO sync_devices (id, space_id, token_hash, created_at) VALUES (?, ?, ?, 0)',
        )
        .bind(`device ${id}`, id, `token ${id}`),
    ]);
  }
  /** What happens in the middle: once it has the list, around the marks, and before R2 deletes. */
  const hooks = {
    afterList: async () => {},
    beforeMark: async () => {},
    afterMark: async () => {},
    beforeDelete: async () => {},
  };
  /** How many times it asked for the list. */
  const asked = { lists: 0 };
  const db: Database = {
    prepare: (query) => {
      const isList =
        query.startsWith('SELECT photo_id') && query.includes("IN ('stored', 'leaving')");
      const isMark = query.includes("SET state = 'leaving'");
      const wrap = (statement: ReturnType<Database['prepare']>): typeof statement => ({
        ...statement,
        bind: (...values) => wrap(statement.bind(...values)),
        async all() {
          if (isMark) await hooks.beforeMark();
          const result = await statement.all();
          if (isMark) await hooks.afterMark();
          if (isList) {
            asked.lists++;
            await hooks.afterList();
          }
          return result;
        },
      });
      return isMark || isList ? wrap(tables.prepare(query)) : tables.prepare(query);
    },
    batch: tables.batch,
  };
  const { bucket, files } = createTestBucket(() => hooks.beforeDelete());
  const disk = createTestStorage();
  const kept = new Map<string, string>();
  let isSpaceDeleted = false;
  const storage = {
    async get<T>(key: string) {
      return kept.get(key) as T | undefined; // As the runtime, which can't check it either.
    },
    put: async (key: string, value: string) => void kept.set(key, value),
  };

  const budget = { spend: () => {}, refusal: () => undefined };
  let room: MergeableStore;
  let records: RoomRecords;
  let photos: ReturnType<typeof createRoomPhotos>;
  let looking: Promise<void> = Promise.resolve();
  /** What the room knows of its id. */
  const path = { id: 'mine' };
  /** Starts the room, or wakes it up without its memory. */
  function start() {
    room = createMergeableStore();
    const rethrow = (error: unknown) => {
      throw error;
    };
    records = createRoomRecords(room, disk.storage, budget, rethrow, (saved) => {
      if (mayFreePhotos(saved)) looking = photos.afterDeletion(path.id);
    });
    records.load();
    photos = createRoomPhotos({
      storage,
      db,
      bucket,
      readStored: (read) => records.readStored(read),
      isSaved: () => records.isSaved(),
      isSpaceDeleted: async () => isSpaceDeleted,
    });
  }
  start();

  /** Gives the room all that a device has, without waiting for it to be saved. */
  function send(device: MergeableStore) {
    const [[deviceTables]] = device.getMergeableContent();
    for (const [tableId, [tableRows]] of Object.entries(deviceTables)) {
      for (const [rowId, [cells]] of Object.entries(tableRows)) {
        for (const [cellId, [cell]] of Object.entries(cells)) {
          records.accept([tableId, rowId], cellId, cell);
        }
      }
    }
    room.merge(device);
  }
  async function sync(device: MergeableStore) {
    send(device);
    // Until it is saved, which a slow computer takes longer to do. Some tests never let it.
    for (let turn = 0; turn === 0 || (turn < 200 && !records.isSaved()); turn++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await looking;
  }

  async function upload(photoId: string, spaceId = 'mine') {
    const tokenHash = `token ${spaceId}`;
    const answer = await reserveUpload(tables, { tokenHash, spaceId, photoId, bytes: MB });
    if (answer !== 'reserved') return answer;
    for (const key of Object.values(filesOf(spaceId, photoId))) {
      await bucket.put(key, new Uint8Array());
    }
    await confirmUpload(tables, { spaceId, photoId });
    return 'stored';
  }
  /** The photos that have both files, of the space `mine` if nothing else is said. */
  const stored = (spaceId = 'mine') =>
    [...files]
      .filter((key) => key.startsWith(`${spaceId}/`) && files.has(`${key}.thumb`))
      .map((key) => key.slice(spaceId.length + 1))
      .sort();
  const states = () =>
    rows('SELECT photo_id, state FROM photos ORDER BY photo_id').map(({ photo_id, state }) => [
      photo_id,
      state,
    ]);
  const uploadOf = (photoId: string) =>
    String(rows(`SELECT upload FROM photos WHERE photo_id = '${photoId}'`)[0]?.upload);
  const bytes = () =>
    rows('SELECT bytes FROM photo_usage ORDER BY owner').map((row) => Number(row.bytes) / MB);
  return {
    ...{
      asked,
      path,
      hooks,
      disk,
      kept,
      files,
      start,
      send,
      sync,
      upload,
      stored,
      states,
      bytes,
      bucket,
    },
    uploadOf,
    db: tables,
    looking: () => looking,
    look: () => photos.lookSometimes('mine'),
    deleteSpace: () => (isSpaceDeleted = true),
    readStored: () => records.readStored(() => {}),
    closeRecords: () => records.close(),
  };
}

/** A device with a recipe for each photo, whose ids are those of the photos in capitals. */
function deviceWith(...photoIds: string[]): MergeableStore {
  const device = createMergeableStore();
  for (const id of photoIds) {
    device.setRow('recipes', id.toUpperCase(), { title: 'Mole', createdAt: 1 });
    device.setRow('recipePhotos', id, {
      recipeId: id.toUpperCase(),
      pickedAt: 1,
      replacedAt: null,
    } as never); // TinyBase's types of a store without a schema leave out null.
  }
  return device;
}
const noteIn = (kept: ReadonlyMap<string, string>) => JSON.parse(kept.get(PHOTOS_KEY) ?? '{}');
const copyOf = (device: MergeableStore) =>
  createMergeableStore().setMergeableContent(device.getMergeableContent());

async function setupWith(...photoIds: string[]) {
  const test = await setup();
  for (const id of photoIds) await test.upload(id);
  const device = deviceWith(...photoIds);
  await test.sync(device);
  return { ...test, device };
}

describe('at once, when the room has saved it', () => {
  it('deletes the photo whose row is deleted, forgets it and gives its room back', async () => {
    const { device, sync, stored, states, bytes, files, kept } = await setupWith('a', 'b');
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(stored()).toEqual(['b']);
    expect(files.size).toBe(2);
    expect(states()).toEqual([['b', 'stored']]);
    expect(bytes()).toEqual([1, 1]);
    expect(noteIn(kept)).toEqual({ lookedAt: 0, day: '2027-01-01', looks: 1, withoutRow: {} });
  });

  it('waits for the rest of the messages, which are not saved yet', async () => {
    const { device, send, looking, stored } = await setupWith('a', 'b');
    device.delRow('recipePhotos', 'a');
    send(device);
    for (let message = 0; message < 20; message++) {
      await new Promise((resolve) => setTimeout(resolve));
      device.setCell('recipes', 'B', 'title', `Mole ${message}`);
      send(device);
    }
    await vi.waitFor(() => expect(stored()).toEqual(['b']));
    await looking();
  });

  it('deletes the photo of a deleted recipe whose row an older app left', async () => {
    const { device, sync, stored } = await setupWith('a', 'b');
    device.delRow('recipes', 'A');
    await sync(device);
    expect(stored()).toEqual(['b']);
  });

  it('never touches another space that has a photo with the same id', async () => {
    const { device, sync, upload, stored, states } = await setupWith('a');
    await upload('a', 'other');
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect([stored(), stored('other')]).toEqual([[], ['a']]);
    expect(states()).toEqual([['a', 'stored']]);
  });

  it('knows a photo however its id is written, and keeps it if any row does', async () => {
    const { device, sync, stored } = await setupWith('a', 'b');
    device.setRow('recipePhotos', 'A', { recipeId: 'A', pickedAt: 2 });
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
    device.delRow('recipePhotos', 'A');
    await sync(device);
    expect(stored()).toEqual(['b']);
  });

  it.each([
    ['a', 'A'],
    ['A', 'a'],
  ])('keeps a photo if one of its two rows is there: %s, and not %s', (there, deleted) => {
    const rows = readPhotoRows((read) => {
      for (const [id, cells] of [
        [there, { recipeId: ['1', 'r'] }],
        [deleted, { recipeId: ['1'] }],
      ] as const) {
        read(JSON.stringify(['recipePhotos', id]), cells);
      }
      return true;
    });
    expect(rows).toEqual(new Map([['a', 'kept']]));
  });

  it('takes nothing for deleted without the mark of a deletion', () => {
    const rows = readPhotoRows((read) => {
      read('["recipePhotos","a"]', {});
      read('["recipePhotos","b"]', { recipeId: [''] });
      read('[]', { theme: ['1'] });
      return true;
    });
    expect(rows).toEqual(
      new Map([
        ['a', 'kept'],
        ['b', 'kept'],
      ]),
    );
  });

  it('deletes as many as there are in several goes, and leaves the rest for later', async () => {
    const ids = Array.from({ length: DELETED_AT_ONCE * MOST_BATCHES + 5 }, (_, i) => `p${i}`);
    const { db, sync, stored, states, bucket, look } = await setup();
    await db.batch(
      ids.map((id) =>
        db.prepare("INSERT INTO photos VALUES ('mine', ?, 1, 'stored', 0, '', 1)").bind(id),
      ),
    );
    for (const key of ids.flatMap((id) => Object.values(filesOf('mine', id)))) {
      await bucket.put(key, new Uint8Array());
    }
    const device = deviceWith(...ids);
    device.delTable('recipePhotos');
    await sync(device);
    expect([stored().length, states().length]).toEqual([5, 5]);
    await look();
    expect(stored()).toEqual([]);
  });
});

describe('keeps a photo', () => {
  it('that is replaced, or whose recipe is recently deleted', async () => {
    const { device, sync, look, stored } = await setupWith('a', 'b');
    device.setCell('recipePhotos', 'a', 'replacedAt', START);
    device.setCell('recipes', 'B', 'deletedAt', START);
    await sync(device);
    wait(90 * DAY);
    await look();
    expect(stored()).toEqual(['a', 'b']);
  });

  it('whose row, or whose recipe, was changed by a device that did not know', async () => {
    const { device, sync, look, stored } = await setupWith('a', 'b');
    const away = copyOf(device);
    device.delRow('recipePhotos', 'a').delRow('recipes', 'B');
    wait(1000);
    away.setCell('recipePhotos', 'a', 'pickedAt', 9).setCell('recipes', 'B', 'title', 'Pozole');
    const both = copyOf(device).merge(away);
    await sync(away);
    await sync(both);
    wait(DAY);
    await look();
    expect(stored()).toEqual(['a', 'b']);
    // A device with the rule deletes the rest.
    both.delRow('recipePhotos', 'a').delRow('recipes', 'B');
    await sync(both);
    expect(stored()).toEqual([]);
  });

  it('of a sample recipe, which can be added again', async () => {
    const { device, sync, upload, stored } = await setupWith('a');
    await upload('b');
    device.setRow('recipes', 'sample-red-rice', { title: 'Arroz', createdAt: 1 });
    device.setRow('recipePhotos', 'b', { recipeId: 'sample-red-rice' });
    await sync(device);
    device.delRow('recipes', 'sample-red-rice');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
    device.delRow('recipePhotos', 'b');
    await sync(device);
    expect(stored()).toEqual(['a']);
  });

  it('of a recipe that is only missing', async () => {
    const { sync, upload, look, stored } = await setup();
    await upload('a');
    const device = createMergeableStore();
    device.setRow('recipePhotos', 'a', { recipeId: 'nowhere' });
    await sync(device);
    await look();
    expect(stored()).toEqual(['a']);
  });

  it('while something of the space can not be read, also after waking up', async () => {
    const { device, sync, disk, start, look, stored } = await setupWith('a', 'b');
    disk.run("INSERT INTO buckets VALUES (99, '{half', '', 0)");
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
    start(); // It sets that bucket aside.
    wait(DAY);
    await look();
    expect(stored()).toEqual(['a', 'b']);
    disk.run("UPDATE buckets SET records = '{}' WHERE id < 0"); // It could be what TinyBase refused.
    await look();
    expect(stored()).toEqual(['a', 'b']);
    disk.run('DELETE FROM buckets WHERE id < 0');
    await look();
    expect(stored()).toEqual(['b']);
  });

  it('while the room has something that is not saved', async () => {
    const { device, send, readStored } = await setupWith('a');
    expect(readStored()).toBe(true);
    device.setCell('recipes', 'A', 'title', 'Pozole');
    send(device);
    expect(readStored()).toBe(false);
    await Promise.resolve();
    expect(readStored()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(readStored()).toBe(true);
  });

  it('while the room has something that was too large to store', async () => {
    const { device, sync, disk, readStored } = await setupWith('a');
    for (const { id, records } of disk.run('SELECT id, records FROM buckets')) {
      const large = { ...JSON.parse(String(records)), '["x","y"]': { c: ['1', 'x'.repeat(8e6)] } };
      disk.storage.sql.exec(
        'UPDATE buckets SET records = ? WHERE id = ?',
        JSON.stringify(large),
        Number(id),
      );
    }
    device.setCell('recipePhotos', 'a', 'pickedAt', 2);
    await sync(device);
    expect(readStored()).toBe(false);
  });

  it('if its row comes back once it is marked', async () => {
    const { device, sync, send, hooks, stored, states, bytes, upload } = await setupWith('a', 'b');
    device.delRow('recipePhotos', 'a').delRow('recipePhotos', 'b');
    const back = copyOf(device);
    wait(1000);
    back.setRow('recipePhotos', 'a', { recipeId: 'A' });
    let answer: unknown;
    hooks.afterMark = async () => {
      answer = await upload('a');
      send(back);
    };
    await sync(device);
    expect(answer).toBe('busy');
    expect(stored()).toEqual(['a']);
    expect(states()).toEqual([['a', 'stored']]);
    expect(bytes()).toEqual([1, 1]);
  });

  it('of a space that is being deleted, which does it itself', async () => {
    const { device, sync, deleteSpace, look, stored, states, kept } = await setupWith('a');
    deleteSpace();
    device.delRow('recipePhotos', 'a');
    await sync(device);
    await look();
    expect([stored(), states(), kept.size]).toEqual([['a'], [['a', 'stored']], 0]);
  });

  it('of a space whose deletion starts meanwhile', async () => {
    const { device, sync, deleteSpace, hooks, stored, kept } = await setupWith('a');
    hooks.afterList = async () => void deleteSpace();
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect([stored(), kept.size]).toEqual([['a'], 0]); // Nothing may be written after it.
  });

  it('of a space whose deletion starts once it is marked', async () => {
    const { device, sync, deleteSpace, hooks, stored } = await setupWith('a');
    hooks.afterMark = async () => void deleteSpace();
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(stored()).toEqual(['a']);
  });

  it('that is uploaded again just before the mark, as R2 had lost it', async () => {
    const { device, sync, hooks, db, uploadOf, stored, states } = await setupWith('a', 'b', 'c');
    hooks.beforeMark = () => forgetStored(db, MINE_A, uploadOf('a'));
    device.delRow('recipePhotos', 'a').delRow('recipePhotos', 'c');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
    expect(states()).toEqual([
      ['a', 'uploading'],
      ['b', 'stored'],
    ]);
  });

  it('while the room is closed, as its records are being deleted', async () => {
    const { closeRecords, readStored } = await setupWith('a');
    closeRecords();
    expect(readStored()).toBe(false);
  });
});

describe('when it stops halfway', () => {
  const fail = async () => {
    throw new Error('Not now');
  };
  it('puts back what is whole, also with the cleanup of before, and tries again', async () => {
    const { device, sync, hooks, db, bucket, stored, states, start, look } = await setupWith(
      'a',
      'b',
    );
    hooks.beforeDelete = fail;
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
    expect(states()).toEqual([
      ['a', 'leaving'],
      ['b', 'stored'],
    ]);
    hooks.beforeDelete = async () => {};
    start();
    wait(LOST_AFTER_MS + 1);
    await cleanUpPhotos(db, bucket);
    expect(states()).toEqual([
      ['a', 'stored'],
      ['b', 'stored'],
    ]);
    await look();
    expect(stored()).toEqual(['b']);
  });

  it('does not forget one that an upload from before stores meanwhile', async () => {
    const { device, sync, hooks, db, states } = await setupWith('a');
    hooks.beforeDelete = async () => void (await confirmUpload(db, MINE_A));
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(states()).toEqual([['a', 'stored']]);
  });

  it('forgets what R2 no longer has whole', async () => {
    const { device, sync, hooks, db, bucket, files, states } = await setupWith('a', 'b');
    hooks.beforeDelete = async () => {
      files.delete('mine/a');
      await fail();
    };
    device.delRow('recipePhotos', 'a');
    await sync(device);
    hooks.beforeDelete = async () => {};
    wait(LOST_AFTER_MS + 1);
    await cleanUpPhotos(db, bucket);
    expect(states()).toEqual([['b', 'stored']]);
    expect(files.size).toBe(2);
  });

  it.each([
    ['one of several', ['a', 'b']],
    ['the only one', ['a']],
  ])('is not done while a photo is left halfway: %s', async (_case, ids) => {
    const { device, sync, hooks, look, db, bucket, stored, states, kept } = await setupWith(...ids);
    await look();
    hooks.beforeDelete = fail;
    device.delRow('recipePhotos', 'a');
    await sync(device);
    hooks.beforeDelete = async () => {};
    await look(); // A device connects before the cleanup.
    expect(states()).toContainEqual(['a', 'leaving']);
    expect(noteIn(kept)).toMatchObject({ lookedAt: 0 });
    wait(LOST_AFTER_MS + 1);
    await cleanUpPhotos(db, bucket);
    expect(states()).toContainEqual(['a', 'stored']);
    await look();
    expect(stored()).toEqual(ids.filter((id) => id !== 'a'));
  });

  it('looks again if the room stopped just after it saved a deletion', async () => {
    const { device, send, hooks, look, stored, start, kept } = await setupWith('a', 'b');
    await look();
    hooks.afterList = () => new Promise(() => {}); // The room stops here.
    device.delRow('recipePhotos', 'a');
    send(device);
    await vi.waitFor(() => expect(noteIn(kept)).toMatchObject({ lookedAt: 0 }));
    hooks.afterList = async () => {};
    start();
    await look();
    expect(stored()).toEqual(['b']);
    expect(noteIn(kept).lookedAt).toBeGreaterThanOrEqual(START);
  });

  it('looks again if the room stopped in the look of every day', async () => {
    const { device, sync, path, hooks, look, stored, start } = await setupWith('a', 'b');
    path.id = '';
    device.delRow('recipePhotos', 'a');
    await sync(device);
    const stopped = new Promise<void>((resolve) => {
      hooks.beforeMark = () => {
        resolve();
        return new Promise(() => {}); // The room stops here.
      };
    });
    void look();
    await stopped;
    hooks.beforeMark = async () => {};
    start();
    await look();
    expect(stored()).toEqual(['b']);
  });

  it('looks when the next device connects if it no longer knew its id, also if it goes on', async () => {
    const { device, sync, path, look, stored } = await setupWith('a', 'b');
    await look();
    path.id = '';
    device.delRow('recipePhotos', 'a');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
    await look();
    expect(stored()).toEqual(['b']);
  });

  it('forgets or keeps only what it marked itself, and not a later mark', async () => {
    const { db, states, upload } = await setup();
    await upload('a');
    const first = { spaceId: 'mine', photoIds: ['a'], markedAt: START };
    const second = { ...first, markedAt: START + 1 };
    expect(await markLeaving(db, first)).toEqual(['a']);
    await confirmUpload(db, MINE_A); // The cleanup puts it back.
    expect(await markLeaving(db, second)).toEqual(['a']);
    await forgetLeaving(db, first);
    await keepLeaving(db, first);
    expect(states()).toEqual([['a', 'leaving']]);
    await keepLeaving(db, second);
    expect(states()).toEqual([['a', 'stored']]);
  });

  it('looks again when the next device connects, although it had looked today', async () => {
    const { device, sync, hooks, look, stored, start, kept } = await setupWith('a', 'b');
    await look();
    expect(kept.size).toBe(1);
    hooks.afterMark = async () => {
      hooks.afterMark = async () => {};
      await fail(); // D1 did it, but the answer was lost.
    };
    device.delRow('recipePhotos', 'a');
    await sync(device);
    device.delRow('recipePhotos', 'b');
    start();
    hooks.beforeDelete = fail;
    await sync(device);
    hooks.beforeDelete = async () => {};
    expect(stored()).toEqual(['a', 'b']);
    expect(JSON.parse(kept.get(PHOTOS_KEY) ?? '')).toMatchObject({ lookedAt: 0 });
  });
});

describe('a photo without a row', () => {
  /** Two with their row, and one without, that the room has seen for `days`. */
  async function setupLost(days: number) {
    const test = await setupWith('a', 'b');
    await test.upload('lost');
    for (let day = 0; day <= days; day++) {
      if (day > 0) wait(DAY);
      await test.look();
    }
    return test;
  }

  it('goes after 30 days in a row, at the next look', async () => {
    const { look, stored, states } = await setupLost(30);
    expect(stored()).toEqual(['a', 'b', 'lost']);
    wait(DAY);
    await look();
    expect(stored()).toEqual(['a', 'b']);
    expect(states()).toHaveLength(2);
  });

  it('counts the look that stops the room, and keeps when it looked before', async () => {
    const { hooks, look, kept, start, stored } = await setupLost(30);
    const before = noteIn(kept);
    wait(DAY);
    const stopped = new Promise<void>((resolve) => {
      hooks.beforeMark = () => {
        resolve();
        return new Promise(() => {}); // The room stops here.
      };
    });
    void look();
    await stopped;
    expect(noteIn(kept)).toEqual({ ...before, day: '2027-02-01', looks: 1 });
    hooks.beforeMark = async () => {};
    start();
    await look();
    expect(noteIn(kept)).toMatchObject({ day: '2027-02-01', looks: 2 });
    expect(stored()).toEqual(['a', 'b']);
  });

  it('is still noted after a deletion, with its same days', async () => {
    const { device, sync, kept } = await setupLost(10);
    const { withoutRow, lookedAt } = noteIn(kept);
    expect(withoutRow).toEqual({ lost: START });
    device.setCell('recipes', 'A', 'title', 'Pozole');
    device.delRow('recipePhotos', 'b');
    await sync(device);
    expect(noteIn(kept)).toMatchObject({ withoutRow, lookedAt });
  });

  it('has its 30 days again if it is uploaded again after it went', async () => {
    const { upload, look, stored } = await setupLost(31);
    expect(stored()).toEqual(['a', 'b']);
    wait(DAY);
    expect(await upload('lost')).toBe('stored');
    for (let day = 0; day <= 30; day++) {
      await look(); // Its row isn't here yet.
      expect(stored()).toEqual(['a', 'b', 'lost']);
      wait(DAY);
    }
    await look();
    expect(stored()).toEqual(['a', 'b']);
  });

  it('has its 30 days again if it is uploaded again while it was there', async () => {
    const { db, upload, uploadOf, look, stored } = await setupLost(25);
    await forgetStored(db, { spaceId: 'mine', photoId: 'lost' }, uploadOf('lost'));
    expect(await upload('lost')).toBe('stored'); // The room saw nothing of this.
    for (let day = 0; day < 30; day++) {
      wait(DAY);
      await look();
    }
    expect(stored()).toEqual(['a', 'b', 'lost']);
    for (let day = 0; day < 32; day++) {
      wait(DAY);
      await look();
    }
    expect(stored()).toEqual(['a', 'b']);
  });

  it('stays if there are as many as with a row', async () => {
    const { upload, look, stored } = await setupWith('a');
    await upload('lost');
    for (let day = 0; day < 40; day++) {
      await look();
      wait(DAY);
    }
    expect(stored()).toEqual(['a', 'lost']);
  });

  it('waits for the device that comes back after a long time', async () => {
    const { device, sync, look, stored } = await setupLost(0);
    wait(200 * DAY);
    await look(); // As it connects, before it says anything.
    device.setRow('recipePhotos', 'lost', { recipeId: 'A' });
    await sync(device);
    wait(DAY);
    await look();
    expect(stored()).toEqual(['a', 'b', 'lost']);
  });

  it('counts from the start again if it had a row, and is deleted with it', async () => {
    const { device, sync, look, stored, kept } = await setupLost(20);
    device.setRow('recipePhotos', 'lost', { recipeId: 'A' });
    await sync(device);
    wait(DAY);
    await look();
    expect(JSON.parse(kept.get(PHOTOS_KEY) ?? '')).toMatchObject({ withoutRow: {} });
    wait(40 * DAY);
    await look();
    expect(stored()).toContain('lost');
    device.delRow('recipePhotos', 'lost');
    await sync(device);
    expect(stored()).toEqual(['a', 'b']);
  });

  it('stays if its row comes once it is marked', async () => {
    const { device, send, look, hooks, stored, states } = await setupLost(30);
    hooks.afterMark = async () => {
      device.setRow('recipePhotos', 'lost', { recipeId: 'A' });
      send(device);
    };
    wait(DAY);
    await look();
    expect(stored()).toEqual(['a', 'b', 'lost']);
    expect(states()).toContainEqual(['lost', 'stored']);
  });

  it('stays if the room lost its rows', async () => {
    const { disk, start, look, stored } = await setupLost(0);
    disk.run('DELETE FROM buckets');
    start();
    for (let day = 0; day < 40; day++) {
      wait(DAY);
      await look();
    }
    expect(stored()).toEqual(['a', 'b', 'lost']);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Kept 3 photos'));
  });
});

describe('what it costs', () => {
  it('looks at most once in some hours, also after waking up, and writes one row', async () => {
    const { look, kept, start, disk, db } = await setupWith('a');
    const asked = vi.spyOn(db, 'prepare');
    const read = disk.state.read;
    await look();
    const once = asked.mock.calls.length;
    expect(disk.state.read - read).toBeLessThanOrEqual(16);
    const note = kept.get(PHOTOS_KEY);
    wait(LOOK_EVERY_MS - 1);
    await look();
    start();
    await look();
    expect(asked).toHaveBeenCalledTimes(once);
    expect(kept.get(PHOTOS_KEY)).toBe(note);
    wait(1);
    await look();
    expect(kept.get(PHOTOS_KEY)).not.toBe(note);
  });

  it('asks D1 for the photos at most so many times a day, also after waking up', async () => {
    const { device, sync, start, look, asked, stored } = await setupWith('a', 'b');
    wait(23 * HOUR);
    for (let time = 0; time < DAILY_LOOKS + 20; time++) {
      device.setRow('recipes', 'x', { title: 'Mole' });
      device.delRow('recipes', 'x');
      await sync(device);
      if (time % 30 === 0) start();
      if (time % 7 === 0) await look();
    }
    expect(asked.lists).toBe(DAILY_LOOKS);
    device.delRow('recipePhotos', 'a');
    await sync(device);
    await look();
    expect([asked.lists, stored()]).toEqual([DAILY_LOOKS, ['a', 'b']]);
    wait(2 * HOUR); // It is another day.
    await look();
    expect(stored()).toEqual(['b']);
  });

  it('counts also the looks that fail each time that a device connects', async () => {
    const { start, look, asked, disk } = await setupWith('a');
    disk.run("INSERT INTO buckets VALUES (-1, '{}', '', 0)");
    for (let time = 0; time < DAILY_LOOKS + 20; time++) {
      start();
      await look();
    }
    expect(asked.lists).toBeLessThanOrEqual(DAILY_LOOKS);
  });

  it('reads no rows and writes nothing in a space without photos', async () => {
    const { sync, look, disk, kept } = await setup();
    const device = createMergeableStore();
    device.setRow('recipes', 'r', { title: 'Mole' });
    await sync(device);
    const all = vi.spyOn(disk.storage.sql, 'exec');
    device.delRow('recipes', 'r');
    await sync(device);
    await look();
    expect(all.mock.calls.filter(([query]) => query === 'SELECT records FROM buckets')).toEqual([]);
    expect(kept.size).toBe(0);
  });
});
