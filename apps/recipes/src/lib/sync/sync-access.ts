import type { SyncAccess } from '@/sync/access';

import type { KeyValueStorage } from '../chef/device-id';

import type { SyncClient } from './client';

/** Holds the id of the one membership whose first sync is done. */
export const FIRST_SYNC_KEY = 'recipes.syncFirstDone';

export type AccessDeps = Readonly<{
  client: Pick<SyncClient, 'getTicket'>;
  /**
   * Where the mark is kept. It must be lost together with the recipes, so never in secure
   * storage, which on iOS survives uninstalling the app.
   */
  marks: KeyValueStorage;
}>;

/**
 * A membership's way into its space. The mark names the membership, so it never counts for
 * another one, also if the app closes halfway through a change, and a membership that outlived
 * the recipes starts with a first sync.
 */
export function createSyncAccess(
  { id, token }: Readonly<{ id: string; token: string }>,
  { client, marks }: AccessDeps,
): SyncAccess {
  let isDone = false;
  return {
    getTicket: (signal) => client.getTicket(token, signal),
    firstSyncDone() {
      try {
        // Not only once: on web, another tab may have finished it.
        isDone ||= marks.getItem(FIRST_SYNC_KEY) === id;
      } catch {
        // It can't be known. One first sync too many loses nothing.
      }
      return isDone;
    },
    markFirstSyncDone() {
      marks.setItem(FIRST_SYNC_KEY, id);
      isDone = true;
    },
  };
}
