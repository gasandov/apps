import { openDevice } from '@/lib/backup/__tests__/backup-helpers';

import { DELETION_CLOCK_KEY, deleteByHand, deleteExpired, deleteForGood } from '../delete-expired';
import type { ClockReading } from '../deletion-clock';
import { moveToRecentlyDeleted, recoverRecipe } from '../recently-deleted';
import { addRecipe } from '../recipes';
import { pastaInput } from './helpers';
import { deps, now, resetClock } from './sync-helpers';

jest.mock('@/lib/uuid', () => ({}));

beforeEach(resetClock);

const DAY = 24 * 60 * 60_000;

/** A device with a deleted recipe that has a photo, and another recipe with its own. */
async function setUp() {
  const device = await openDevice();
  const { store, storage, photos } = device;
  photos.set('photo:a', new Uint8Array()).set('photo:b', new Uint8Array());
  const id = addRecipe(store, pastaInput({ photoUri: 'photo:a' }), deps);
  const kept = addRecipe(store, pastaInput({ photoUri: 'photo:b' }), deps);
  const start = now();
  moveToRecentlyDeleted(store, id, () => start);
  await storage.save();
  const texts = new Map<string, string>();
  const memory = {
    getItem: (key: string) => texts.get(key) ?? null,
    setItem: (key: string, text: string) => void texts.set(key, text),
  };
  let clock: ClockReading | undefined;
  const look = (day: number, options: Partial<Parameters<typeof deleteExpired>[0]> = {}) => {
    clock = { now: start + day * DAY, space: 'one' };
    return deleteExpired({ store, storage, memory, readClock: () => clock, ...options });
  };
  return { ...device, id, kept, texts, look, stopClock: () => (clock = undefined) };
}

it('keeps the photo for the 60 days, and then deletes it with the recipe, saved', async () => {
  const { store, look, id, kept, photos, disk } = await setUp();
  expect(await look(0)).toEqual([]);
  for (const day of [29, 31, 59]) {
    expect(await look(day)).toEqual([]);
  }
  expect([...photos.keys()]).toEqual(['photo:a', 'photo:b']);
  expect(await look(60)).toEqual([id]);
  expect(store.getRowIds('recipes')).toEqual([kept]);
  expect([...photos.keys()]).toEqual(['photo:b']);
  expect((await openDevice(disk)).store.getRowIds('recipes')).toEqual([kept]);
});

it('keeps the photo until the deletion is saved', async () => {
  const { store, storage, id, photos, disk } = await setUp();
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  disk.isFull = true;
  await deleteForGood(store, storage, [id]);
  await storage.save();
  expect(photos.has('photo:a')).toBe(true);
  disk.isFull = false;
  await storage.save();
  expect(photos.has('photo:a')).toBe(false);
  error.mockRestore();
});

it('does not delete what another tab had recovered, or while nothing can be saved', async () => {
  const { store, storage, look, id } = await setUp();
  await look(0);
  expect(await look(61, { storage: { ...storage, save: async () => false } })).toEqual([]);
  const save = async () => {
    recoverRecipe(store, id); // Saving reads what the other tabs saved.
    return storage.save();
  };
  expect(await look(61, { storage: { ...storage, save } })).toEqual([]);
  await deleteForGood(store, storage, [id]);
  expect(store.hasRow('recipes', id)).toBe(true);
});

it('says only which ones it deleted, not one that a merge brought back meanwhile', async () => {
  const { store, storage, look, id } = await setUp();
  await look(0);
  const merge: typeof storage.merge = async (action) => {
    const merged = await storage.merge(action);
    addRecipe(store, pastaInput(), { ...deps, newId: () => id });
    return merged;
  };
  expect(await look(61, { storage: { ...storage, merge } })).toEqual([]);
  expect(store.hasRow('recipes', id)).toBe(true);
});

it('does nothing if the moment passed while it saved, or if it can not remember', async () => {
  const { storage, look, stopClock } = await setUp();
  await look(0);
  const save = () => {
    stopClock();
    return storage.save();
  };
  expect(await look(61, { storage: { ...storage, save } })).toEqual([]);
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const memory = {
    getItem: () => null,
    setItem: () => {
      throw new Error('Full');
    },
  };
  expect(await look(61, { memory })).toEqual([]);
  expect(error).toHaveBeenCalledTimes(1);
  error.mockRestore();
});

it('saves and writes only when there is something to count', async () => {
  const { store, storage, look, id, texts } = await setUp();
  const save = jest.fn(storage.save);
  const options = { storage: { ...storage, save } };
  for (const day of [0, 0.01, 0.02]) {
    await look(day, options);
  }
  expect(save).toHaveBeenCalledTimes(1);
  await look(0.1, options);
  expect(save).toHaveBeenCalledTimes(2);
  recoverRecipe(store, id);
  await look(5, options);
  expect(save).toHaveBeenCalledTimes(2);
  expect([...texts.keys()]).toEqual([DELETION_CLOCK_KEY]);
});

describe('deleting for good by hand', () => {
  it('says what became of the recipe', async () => {
    const { store, storage, id } = await setUp();
    recoverRecipe(store, id);
    expect(await deleteByHand(store, storage, id)).toBe('recovered');
    moveToRecentlyDeleted(store, id, now);
    expect(await deleteByHand(store, storage, id)).toBe('deleted');
    // Or already, on another device.
    expect(await deleteByHand(store, storage, id)).toBe('deleted');
  });

  it('never rejects if it can not be done', async () => {
    const { store, storage, id } = await setUp();
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const merge = () => Promise.reject(new Error('No'));
    expect(await deleteByHand(store, { ...storage, merge }, id)).toBe('failed');
    expect(store.hasRow('recipes', id)).toBe(true);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
