import { isRecord } from '@apps/shared';

import type { DeletedRecipe } from './recently-deleted';

/**
 * When a recently deleted recipe is deleted for good (decision 0031). A mistake here
 * loses a recipe on every device, so when in doubt it stays:
 *
 * - The date in the recipe comes from the clock of the device that deleted it, which may
 *   be wrong. So each device also counts how long it has itself seen the recipe deleted,
 *   and needs 30 days of both.
 * - A device that syncs counts with the server's clock. One that never has can only look at
 *   its own: more than a week without opening the app may as well be a clock that jumped,
 *   and doesn't count.
 * - One that synced before and no longer does deletes nothing: another device may have
 *   recovered the recipe, and this one could not know.
 */

const DAY_MS = 24 * 60 * 60_000;
export const DAYS_TO_RECOVER = 30;
const LIMIT_MS = DAYS_TO_RECOVER * DAY_MS;
/** By its own clock, a longer time between two looks doesn't count. */
export const LONGEST_STEP_MS = 7 * DAY_MS;

/** What a clock says (ms), and whether it is the server's. */
export type ClockReading = Readonly<{ now: number; isServer: boolean }>;

/** What this device remembers between looks. It never syncs. */
export type DeletionClock = Readonly<{
  last?: ClockReading;
  /** Whether it ever saw the server's clock, so others may have these recipes. */
  hasSynced: boolean;
  /** The time that this device has counted, since its first look (ms). */
  counted: number;
  /** For each deleted recipe, `counted` when this device first saw it. */
  seen: ReadonlyMap<string, Readonly<{ deletedAt: number; from: number }>>;
}>;

export const NEW_CLOCK: DeletionClock = { hasSynced: false, counted: 0, seen: new Map() };

type Marks = readonly Pick<DeletedRecipe, 'id' | 'deletedAt'>[];

function timePassed(last: ClockReading | undefined, { now, isServer }: ClockReading): number {
  const passed = last === undefined ? 0 : Math.max(0, now - last.now);
  return (last?.isServer && isServer) || passed <= LONGEST_STEP_MS ? passed : 0;
}

/** The clock after looking at it now, with these recipes deleted. */
export function lookAtClock(
  clock: DeletionClock,
  marks: Marks,
  reading: ClockReading,
): DeletionClock {
  const counted = clock.counted + timePassed(clock.last, reading);
  return {
    last: reading,
    hasSynced: clock.hasSynced || reading.isServer,
    counted,
    seen: new Map(
      marks.map(({ id, deletedAt }) => {
        const before = clock.seen.get(id);
        // Recovered and deleted again, it starts from zero.
        return [id, before?.deletedAt === deletedAt ? before : { deletedAt, from: counted }];
      }),
    ),
  };
}

/** The recipes whose 30 days are over for sure, just after `lookAtClock`. */
export function expiredRecipes({ last, hasSynced, counted, seen }: DeletionClock): string[] {
  if (last === undefined || (hasSynced && !last.isServer)) {
    return [];
  }
  return [...seen].flatMap(([id, { deletedAt, from }]) => {
    const sinceDate = last.now - deletedAt;
    // A date in the future is of a wrong clock and says nothing.
    const isDateOver = sinceDate < 0 || sinceDate >= LIMIT_MS;
    return isDateOver && counted - from >= LIMIT_MS ? [id] : [];
  });
}

/**
 * How many days are left to recover it, by its date; 0 if they are over. Undefined if the date
 * is in the future, as only the count of `lookAtClock` knows then. Not for less than a day: the
 * screen's `now` may be of this morning, and clocks are never exactly the same.
 */
export function daysLeft(deletedAt: number, now: number): number | undefined {
  if (deletedAt - now > DAY_MS) {
    return undefined;
  }
  const days = Math.ceil((deletedAt + LIMIT_MS - now) / DAY_MS);
  return Math.min(DAYS_TO_RECOVER, Math.max(0, days));
}

export function clockToText({ seen, ...clock }: DeletionClock): string {
  return JSON.stringify({ ...clock, seen: [...seen] });
}

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Starts from zero, and may have synced. It only keeps recipes for longer. */
const DAMAGED: DeletionClock = { ...NEW_CLOCK, hasSynced: true };

/** What `clockToText` wrote. */
export function parseClock(text: string | null): DeletionClock {
  if (text === null) {
    return NEW_CLOCK;
  }
  let saved: unknown;
  try {
    saved = JSON.parse(text);
  } catch {
    return DAMAGED;
  }
  if (!isRecord(saved) || !isRecord(saved.last) || !Array.isArray(saved.seen)) {
    return DAMAGED;
  }
  const { last, hasSynced, counted, seen } = saved;
  if (!isTime(last.now) || !isTime(counted)) {
    return DAMAGED;
  }
  return {
    last: { now: last.now, isServer: last.isServer === true },
    hasSynced: hasSynced !== false,
    counted,
    seen: new Map(
      seen.flatMap((entry: unknown) => {
        const [id, mark]: unknown[] = Array.isArray(entry) ? entry : [];
        return typeof id === 'string' &&
          isRecord(mark) &&
          isTime(mark.deletedAt) &&
          isTime(mark.from)
          ? [[id, { deletedAt: mark.deletedAt, from: mark.from }] as const]
          : [];
      }),
    ),
  };
}
