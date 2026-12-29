import type { RoomStorage } from 'cloudflare:workers';
import type { Bucket } from '../photos/bucket';
import { deletePhotosOf } from '../photos/cleanup';
import { ACCESS_CHECK_MS } from './access-check';
import type { Database } from './database';
import { DATABASE_MS, within } from './time-limit';
import { countRows } from './write-budget';

/** Where a room notes that its space is being deleted, with the space's ID. */
export const DELETION_KEY = 'deleting';

/** When the room goes on by itself, if whoever asked never got to the end. Then every `ACCESS_CHECK_MS`. */
const GO_ON_MS = 60_000;

/**
 * The most rows that a room writes to delete itself: the note, the alarm, and all that it may have
 * (16 buckets, some unreadable ones, the budget, the note and the alarm).
 */
const DELETION_ROWS = 25;

type Storage = Pick<RoomStorage, 'get' | 'put' | 'getAlarm' | 'setAlarm' | 'deleteAll'>;

/**
 * Deletes all that the cloud has of a space, once a device of it has asked (task S9). The room does
 * it, because only the room can note it in the same place as the recipes and go on by itself.
 *
 * 1. Note it, with an alarm. Before this nothing has changed. After it the end is certain: the room
 *    lets nobody in, and its alarm goes on if this stops halfway.
 * 2. Close every connection, and save nothing more.
 * 3. Delete the space in D1, and with it its codes, devices, tickets and link to Google. Until then, any of its
 *    devices can also ask again.
 * 4. Delete its photos in R2, now that nobody can start to upload another one.
 * 5. Delete all that the room stores, the note and the alarm included, all or nothing.
 *
 * Each step can be repeated. The note goes last, so there is never data left that nobody will delete.
 */
export function createSpaceDeletion(
  storage: Storage,
  db: Database,
  photos: Bucket,
  /** Must also keep the room from saving anything else. */
  closeAll: () => void,
) {
  /** Two devices may ask at once, and the alarm may come meanwhile. It stays once it is done. */
  let running: Promise<void> | undefined;
  let isRinging = false;

  const notedSpace = () => storage.get<string>(DELETION_KEY);

  async function planAlarm(ms: number): Promise<void> {
    await storage.setAlarm(Date.now() + ms);
    void countRows(db, 1);
  }

  /** While an alarm rings, the runtime says that there is none. */
  async function planLostAlarm(): Promise<void> {
    if (!isRinging && (await storage.getAlarm()) === null) await planAlarm(GO_ON_MS);
  }

  async function note(spaceId: string): Promise<void> {
    if ((await notedSpace()) === undefined) {
      // Without waiting in between, both are written or none.
      await Promise.all([
        storage.setAlarm(Date.now() + GO_ON_MS),
        storage.put(DELETION_KEY, spaceId),
      ]);
      void countRows(db, DELETION_ROWS);
    } else {
      await planLostAlarm();
    }
  }

  async function deleteAll(spaceId: string): Promise<void> {
    await note(spaceId);
    closeAll();
    await within(
      DATABASE_MS,
      db.batch([
        // The unfinished sign-ins of its Google account, which only its link can tell.
        db
          .prepare(
            `DELETE FROM google_grants
             WHERE google_sub = (SELECT google_sub FROM google_links WHERE space_id = ?)`,
          )
          .bind(spaceId),
        // The rest of its rows go with it (ON DELETE CASCADE in `migrations/`).
        db.prepare('DELETE FROM sync_spaces WHERE id = ?').bind(spaceId),
      ]),
    );
    await deletePhotosOf(db, photos, spaceId);
    await storage.deleteAll();
  }

  function run(spaceId: string): Promise<void> {
    running ??= deleteAll(spaceId).catch((error: unknown) => {
      running = undefined; // The next one tries again.
      throw error;
    });
    return running;
  }

  return {
    run,

    /** Whether the space is being deleted, or was. Then nobody may come in. */
    async hasStarted(): Promise<boolean> {
      return running !== undefined || (await notedSpace()) !== undefined;
    },

    /** Plans the alarm of a noted deletion again if it was lost. Costs nothing if there is one. */
    async keepAlarm(): Promise<void> {
      if (running === undefined && (await notedSpace()) !== undefined) await planLostAlarm();
    },

    /** Goes on with a deletion that stopped halfway. Says whether there was one. For the alarm. */
    async goOn(): Promise<boolean> {
      const spaceId = await notedSpace();
      if (spaceId === undefined) return false;
      isRinging = true;
      try {
        await run(spaceId);
      } catch (error) {
        // Not thrown: the runtime would try again within seconds, and then give up for good.
        console.error('Could not delete a space yet', error);
        await planAlarm(ACCESS_CHECK_MS);
      } finally {
        isRinging = false;
      }
      return true;
    },
  };
}

export type SpaceDeletion = ReturnType<typeof createSpaceDeletion>;
