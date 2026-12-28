import type { RoomStorage } from 'cloudflare:workers';
import type { Database } from './database';
import { DAILY_ROWS, type LimitReason } from './room-limits';
import { DATABASE_MS, within } from './time-limit';

/**
 * Rows all rooms together may write each day (UTC). The free plan allows 100,000 for all Durable
 * Objects, so the rest stays free for CHEF's and the imports' counters.
 */
export const SHARED_DAILY_ROWS = 60_000;

/** Rows a room reserves at a time. More would waste rows in quiet rooms; fewer costs more writes. */
export const CHUNK = 50;

/** Creating a table writes two rows, and a new room creates two tables. */
const NEW_ROOM_ROWS = 4;

/** After the database fails, how long a room goes on without asking it again. */
const RETRY_MS = 10_000;

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Reserves rows of the shared daily limit, or returns false, writing nothing, if they don't fit.
 * A room whose clock is still on the day before can't set the counter back.
 */
export async function reserveRows(db: Database, day: string, rows: number): Promise<boolean> {
  const { results } = await within(
    DATABASE_MS,
    db
      .prepare(
        `INSERT INTO sync_writes (id, day, reserved) VALUES (1, ?, ?)
         ON CONFLICT (id) DO UPDATE SET day = excluded.day,
           reserved = excluded.reserved + CASE WHEN day = excluded.day THEN reserved ELSE 0 END
         WHERE day < excluded.day OR (day = excluded.day AND reserved + excluded.reserved <= ?)
         RETURNING id`,
      )
      .bind(day, rows, SHARED_DAILY_ROWS)
      .all(),
  );
  return results.length > 0;
}

/**
 * Counts rows that a room writes whatever the limit says: an alarm, or deleting a space. It never
 * fails, as both must go on.
 */
export async function countRows(db: Database, rows: number): Promise<void> {
  try {
    await reserveRows(db, today(), rows);
  } catch {
    console.warn('Could not count some rows');
  }
}

/**
 * How many rows a room may still write today: its own limit, reserved in chunks from the limit that
 * all rooms share. Reservations are kept in the room's storage, so waking up does not waste them.
 */
export function createWriteBudget(storage: Pick<RoomStorage, 'sql'>, db: Database) {
  storage.sql.exec(
    `CREATE TABLE IF NOT EXISTS budget (
       id INTEGER PRIMARY KEY, day TEXT NOT NULL, reserved INTEGER NOT NULL, own INTEGER NOT NULL
     )`,
  );
  const [saved] = storage.sql.exec('SELECT * FROM budget').toArray();

  let day = today();
  const current = saved ?? { day, reserved: 0, own: NEW_ROOM_ROWS };
  const isToday = current.day === day;
  let reserved = isToday ? Number(current.reserved) : 0;
  /** Rows of today that are not records: the new room's tables and this budget's own. */
  let own = isToday ? Number(current.own) : 0;
  let spent = own;
  let sharedIsSpent = false;
  let failedAt = -Infinity;

  function startDay(): void {
    if (day === today()) return;
    day = today();
    reserved = own = spent = 0;
    sharedIsSpent = false;
  }

  const isSpent = () => sharedIsSpent || Math.max(reserved, spent) >= DAILY_ROWS;

  return {
    /** Counts rows the room wrote. */
    spend(rows: number): void {
      startDay();
      spent += rows;
    },

    /** Why the room may not write this many rows now, or undefined if it may. */
    refusal(rows: number): LimitReason | undefined {
      startDay();
      if (spent + rows <= reserved) return undefined;
      return isSpent() ? 'daily_rows' : 'unchecked';
    },

    /** Whether to `reserve` before going on, so that the room can write this many rows. */
    needsMore(rows: number): boolean {
      startDay();
      return spent + rows > reserved && !isSpent() && Date.now() - failedAt >= RETRY_MS;
    },

    /** Reserves another chunk. If the database fails, the room goes on with what it has left. */
    async reserve(): Promise<void> {
      const asked = day;
      try {
        const granted = await reserveRows(db, asked, CHUNK);
        startDay();
        if (day !== asked) return;
        if (!granted) {
          sharedIsSpent = true;
          return;
        }
        reserved += CHUNK;
        own++;
        spent++;
        storage.sql.exec(
          `INSERT INTO budget (id, day, reserved, own) VALUES (1, ?, ?, ?) ON CONFLICT (id)
           DO UPDATE SET day = excluded.day, reserved = excluded.reserved, own = excluded.own`,
          day,
          reserved,
          own,
        );
      } catch (error) {
        failedAt = Date.now();
        console.error('Could not reserve rows', error);
      }
    },
  };
}

export type WriteBudget = ReturnType<typeof createWriteBudget>;
