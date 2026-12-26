import type { KeyValueStorage } from '@/lib/chef/device-id';

/**
 * How many times a day (UTC) the app may connect by itself. The server gives 200
 * tickets, so some are always left for when the person asks.
 */
export const DAILY_ATTEMPTS = 150;
export const ATTEMPTS_KEY = 'recipes.syncAttempts';

export type DailyAttempts = Readonly<{
  /** Counts one more, and returns whether it is allowed. */
  take: () => boolean;
}>;

/**
 * Counts them where the device ID is kept, so that all tabs share the count. It
 * is written before each attempt, so reopening the app, or one that crashes when
 * it connects, can't start again from zero. If it can't be saved, the count
 * lasts only while the app is open.
 */
export function createDailyAttempts(storage: KeyValueStorage, now: () => number): DailyAttempts {
  let inMemory = '';

  function readSaved(): string {
    try {
      return storage.getItem(ATTEMPTS_KEY) ?? '';
    } catch {
      return '';
    }
  }

  return {
    take() {
      const day = Math.floor(now() / (24 * 60 * 60_000));
      // Any other day is over, also a later one: the clock was wrong then.
      const countIn = (text: string) => {
        const [, savedDay, count] = /^(\d+):(\d+)$/.exec(text) ?? [];
        return Number(savedDay) === day ? Number(count) : 0;
      };
      const count = Math.max(countIn(inMemory), countIn(readSaved()));
      if (count >= DAILY_ATTEMPTS) {
        return false;
      }
      inMemory = `${day}:${count + 1}`;
      try {
        storage.setItem(ATTEMPTS_KEY, inMemory);
      } catch {
        // Kept in memory only.
      }
      return true;
    },
  };
}
