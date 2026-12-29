import { isRecord } from '@apps/shared';

import type { DeletedRecipe } from './recently-deleted';

/**
 * When a recently deleted recipe is deleted for good (decision 0031). A mistake here
 * loses a recipe on every device, so when in doubt it stays:
 *
 * - The date in the recipe comes from the clock of the device that deleted it, which may
 *   be wrong. So each device also counts how long it has itself seen the recipe deleted,
 *   and needs 60 days of both.
 * - A device that syncs counts with the server's clock, and starts from zero each time that it
 *   joins a space: until then, nobody there could see the recipe deleted and recover it.
 * - One that never has synced can only look at its own clock: more than a week without opening
 *   the app may as well be a clock that jumped, and doesn't count. Nor does a time that it had
 *   already reached before going back.
 * - One that synced before and no longer does deletes nothing: another device may have
 *   recovered the recipe, and this one could not know.
 */

const DAY_MS = 24 * 60 * 60_000;
/** What the app promises, and shows. */
export const DAYS_TO_RECOVER = 30;
/**
 * When it is really deleted. The days in between, which no text promises, are for a recovery
 * made offline to arrive: the deletion wins over one that arrives later.
 */
export const DAYS_TO_DELETE = 60;
const DELETE_AFTER_MS = DAYS_TO_DELETE * DAY_MS;
/** The same for a photo that was replaced or taken away: a week more than what is promised (decision 0034). */
export const DAYS_TO_DELETE_PHOTO = 37;
export const DELETE_PHOTO_AFTER_MS = DAYS_TO_DELETE_PHOTO * DAY_MS;
/** By its own clock, a longer time between two looks doesn't count. */
export const LONGEST_STEP_MS = 7 * DAY_MS;

/**
 * What a clock says (ms): the server's of a space, or this device's own. `space` is another one
 * each time that the device joins, also the same space (the `id` of `MembershipState`).
 */
export type ClockReading = Readonly<{ now: number; space?: string }>;

/** What this device remembers between looks. It never syncs. */
export type DeletionClock = Readonly<{
  /** By its own clock, the highest time that it has seen. */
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

/** Between two looks at the same clock. */
function timePassed(last: ClockReading, { now, space }: ClockReading): number {
  const passed = Math.max(0, now - last.now);
  return space !== undefined || passed <= LONGEST_STEP_MS ? passed : 0;
}

/** The clock after looking at it now, with these recipes deleted. */
export function lookAtClock(
  clock: DeletionClock,
  marks: Marks,
  reading: ClockReading,
): DeletionClock {
  const { last } = clock;
  const isSameClock = last !== undefined && last.space === reading.space;
  const counted = clock.counted + (isSameClock ? timePassed(last, reading) : 0);
  const isServer = reading.space !== undefined;
  const hasJoined = isServer && !isSameClock;
  return {
    last: isSameClock && last.now > reading.now ? last : reading,
    hasSynced: clock.hasSynced || isServer,
    counted,
    seen: new Map(
      marks.map(({ id, deletedAt }) => {
        const before = hasJoined ? undefined : clock.seen.get(id);
        // Recovered and deleted again, it starts from zero.
        return [id, before?.deletedAt === deletedAt ? before : { deletedAt, from: counted }];
      }),
    ),
  };
}

/**
 * The recipes to delete for good, as their 60 days are over for sure, or the time given. Call it just
 * after `lookAtClock`.
 */
export function expiredRecipes(
  { last, hasSynced, counted, seen }: DeletionClock,
  afterMs = DELETE_AFTER_MS,
): string[] {
  if (last === undefined || (hasSynced && last.space === undefined)) {
    return [];
  }
  return [...seen].flatMap(([id, { deletedAt, from }]) => {
    const sinceDate = last.now - deletedAt;
    // A date in the future is of a wrong clock and says nothing.
    const isDateOver = sinceDate < 0 || sinceDate >= afterMs;
    return isDateOver && counted - from >= afterMs ? [id] : [];
  });
}

/**
 * How many of the promised days are left to recover it, by its date; 0 if they are over, and
 * then it stays until `DAYS_TO_DELETE`, or `DAYS_TO_DELETE_PHOTO`. Undefined if the date is in the future, as only the count of `lookAtClock` knows then. Not for less than a day: the
 * screen's `now` may be of this morning, and clocks are never exactly the same.
 */
export function daysLeft(deletedAt: number, now: number): number | undefined {
  if (deletedAt - now > DAY_MS) {
    return undefined;
  }
  const days = Math.ceil((deletedAt - now) / DAY_MS) + DAYS_TO_RECOVER;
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
    last: { now: last.now, ...(typeof last.space === 'string' && { space: last.space }) },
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
