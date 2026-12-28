import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Database } from './database';
import { DAILY_ROWS } from './room-limits';
import { createTestDatabase } from './test-database';
import { createTestStorage } from './test-storage';
import {
  CHUNK,
  countRows,
  createWriteBudget,
  reserveRows,
  SHARED_DAILY_ROWS,
} from './write-budget';

describe('write budget', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function setup() {
    const { db, rows } = createTestDatabase();
    const { storage, state } = createTestStorage();
    return {
      db,
      rows,
      state,
      open: (database: Database = db) => createWriteBudget(storage, database),
    };
  }

  // A new room starts with the four rows of its tables.
  it('reserves in chunks, counts its own rows, and keeps the rest over a restart', async () => {
    const { open, rows, state } = setup();
    const budget = open();
    expect(budget.refusal(1)).toBe('unchecked');
    expect(budget.needsMore(1)).toBe(true);
    await budget.reserve();
    expect(state.written).toBe(1);
    expect(budget.refusal(CHUNK - 5)).toBeUndefined();
    expect(budget.refusal(CHUNK - 4)).toBe('unchecked');

    budget.spend(10);
    const again = open();
    again.spend(10); // The records count their own rows on load.
    expect(again.refusal(CHUNK - 15)).toBeUndefined();
    expect(again.needsMore(CHUNK - 15)).toBe(false);
    expect(again.needsMore(CHUNK - 14)).toBe(true);
    expect(rows('SELECT day, reserved FROM sync_writes')).toEqual([
      { day: '2026-12-24', reserved: CHUNK },
    ]);
  });

  it('stops at the limit of the room, and starts again the next day', async () => {
    const { open, rows } = setup();
    const budget = open();
    while (budget.needsMore(DAILY_ROWS)) await budget.reserve();
    expect(rows('SELECT reserved FROM sync_writes')).toEqual([{ reserved: DAILY_ROWS }]);
    budget.spend(DAILY_ROWS - DAILY_ROWS / CHUNK - 4);
    expect(budget.refusal(0)).toBeUndefined();
    expect(budget.refusal(1)).toBe('daily_rows');
    expect(open().needsMore(DAILY_ROWS)).toBe(false);

    vi.advanceTimersByTime(12 * 60 * 60_000);
    expect(budget.needsMore(1)).toBe(true);
    await budget.reserve();
    expect(budget.refusal(1)).toBeUndefined();
    expect(rows('SELECT day, reserved FROM sync_writes')).toEqual([
      { day: '2026-12-25', reserved: CHUNK },
    ]);
  });

  it('stops every room at the shared limit, alarms included', async () => {
    const { db, open, rows } = setup();
    expect(await reserveRows(db, '2026-12-24', SHARED_DAILY_ROWS - CHUNK)).toBe(true);
    await countRows(db, 1);
    const budget = open();
    await budget.reserve();
    expect(budget.refusal(1)).toBe('daily_rows');
    expect(budget.needsMore(1)).toBe(false);
    expect(rows('SELECT reserved FROM sync_writes')).toEqual([
      { reserved: SHARED_DAILY_ROWS - CHUNK + 1 },
    ]);
  });

  it('is not set back by a room whose clock is behind', async () => {
    const { db, rows } = setup();
    await reserveRows(db, '2026-12-24', 10);
    expect(await reserveRows(db, '2026-12-23', 10)).toBe(false);
    expect(rows('SELECT day, reserved FROM sync_writes')).toEqual([
      { day: '2026-12-24', reserved: 10 },
    ]);
  });

  it('goes on with what it has while the database fails, and asks again later', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { db, open } = setup();
    const failing = { on: false };
    const budget = open({
      ...db,
      prepare: (query) => {
        if (failing.on) throw new Error('Unavailable');
        return db.prepare(query);
      },
    });
    await budget.reserve();
    failing.on = true;
    await budget.reserve();
    expect(budget.refusal(CHUNK - 5)).toBeUndefined();
    expect(budget.refusal(CHUNK - 4)).toBe('unchecked');
    expect(budget.needsMore(CHUNK)).toBe(false);
    failing.on = false;
    vi.advanceTimersByTime(10_000);
    expect(budget.needsMore(CHUNK)).toBe(true);
    await budget.reserve();
    expect(budget.refusal(CHUNK)).toBeUndefined();

    const broken = {
      ...db,
      prepare: () => {
        throw new Error('Unavailable');
      },
    };
    await expect(countRows(broken, 1)).resolves.toBeUndefined();
  });
});
