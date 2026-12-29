import type { SyncAccess } from '@/sync/access';
import { createServerClock } from '@/sync/server-clock';

import type { KeyValueStorage } from '../chef/device-id';

/** Holds the id of the one membership whose first sync is done. */
export const FIRST_SYNC_KEY = 'recipes.syncFirstDone';

export type FirstSyncMark = Readonly<{
  isDone: (membershipId: string) => boolean;
  /** Throws if it can't be written. */
  setDone: (membershipId: string) => void;
}>;

/**
 * The mark names the membership, so it never counts for another one, also if the app closes
 * halfway through a change. Its storage must be lost together with the recipes, so never the
 * secure one, which on iOS survives uninstalling the app.
 *
 * Create it before the recipes load: it is read only then. The first sync saves the recipes
 * before the mark, so a tab that finds the mark loads those recipes after it. One that another tab
 * writes later says nothing of what this tab has: with it, an old deletion of a sample made here
 * could win over the sample that the other tab brought back. This tab does its own first sync
 * instead, which loses nothing.
 */
export function createFirstSyncMark(storage: KeyValueStorage): FirstSyncMark {
  let doneId: string | null = null;
  try {
    doneId = storage.getItem(FIRST_SYNC_KEY);
  } catch {
    // It can't be known. One first sync too many loses nothing.
  }
  return {
    isDone: (membershipId) => doneId === membershipId,
    setDone(membershipId) {
      storage.setItem(FIRST_SYNC_KEY, membershipId);
      doneId = membershipId;
    },
  };
}

/** A membership's way into its space. */
export function createSyncAccess(
  id: string,
  getTicket: SyncAccess['getTicket'],
  firstSync: FirstSyncMark,
  monotonicNow = () => performance.now(),
): SyncAccess {
  let serverClock: (() => number) | undefined;
  return {
    spaceId: id,
    async getTicket(signal) {
      const answer = await getTicket(signal);
      if ('serverTime' in answer) {
        serverClock = createServerClock(answer.serverTime, monotonicNow);
      }
      return answer;
    },
    serverNow: () => serverClock?.(),
    firstSyncDone: () => firstSync.isDone(id),
    markFirstSyncDone: () => firstSync.setDone(id),
  };
}
