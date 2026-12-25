import { PART_SIZE } from '@/store/upload-parts';

/**
 * What to do after each thing that can happen to the connection. Only decisions:
 * no timers, no network, no store. The codes are those of the room (`CLOSE` in
 * `apps/recipes-api/src/sync/connections.ts`; docs/hosting.md explains them).
 */

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;

/** How long to wait after one failure, two in a row, and so on. The last one repeats. */
export const RETRY_DELAYS_MS = [5 * SECOND, 30 * SECOND, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE];
/** After 4002, before leaving it for the next day: a device that was only behind gets in the second time. */
export const DAILY_CHANGES_DELAYS_MS = [5 * SECOND, 60 * SECOND];
/** A connection that lasted this long means that all is well again. */
export const STABLE_MS = 30 * MINUTE;
/** Smaller parts would spend the rows that a space may write per day. */
export const SMALLEST_PART = 100_000;
/** Up to this much is added to every wait, so that devices and tabs don't all come back at once. */
const JITTER = 0.3;
/** After midnight, as the clock may be some minutes wrong. */
const AFTER_MIDNIGHT_MS = 5 * MINUTE;
const MIDNIGHT_JITTER_MS = 10 * MINUTE;

export type SyncEvent =
  | 'revoked'
  /** The space, or all of them together, wrote all they may today. */
  | 'dailyChanges'
  | 'spaceFull'
  | 'tooManyConnections'
  /** The room could not check something or got no answer in time, while nothing was being sent. */
  | 'unchecked'
  /** The same during an exchange: this device may be too slow for parts of this size. */
  | 'uncheckedWhileSending'
  | 'partTooLarge'
  /** One side got something that it doesn't understand. */
  | 'invalid'
  /** No network, no answer, or the connection was lost. */
  | 'noConnection'
  /** No more tickets today, by the server's count or by ours. */
  | 'dailyConnections'
  | 'wrongClock'
  | 'mockRecipes';

export type WaitReason =
  | 'noConnection'
  /** The server asked to come back later. */
  | 'serverBusy'
  /** It goes on by itself in a moment, in another way. */
  | 'adjusting'
  | 'dailyChanges'
  | 'dailyConnections'
  | 'wrongClock';

export type StopReason =
  'revoked' | 'spaceFull' | 'tooManyConnections' | 'partTooLarge' | 'invalid' | 'mockRecipes';

/** What the policy remembers between connections. */
export type PolicyMemory = Readonly<{
  /** In a row, of any kind that waits longer each time. */
  failures: number;
  dailyChanges: number;
  slow: number;
  tooLarge: number;
  invalid: number;
  /** The size of the next parts (characters). */
  partSize: number;
  /** Whether a new relay connects empty, so that all that is missing in the server goes in parts. */
  startsEmpty: boolean;
}>;

export const NO_TROUBLE: PolicyMemory = {
  failures: 0,
  dailyChanges: 0,
  slow: 0,
  tooLarge: 0,
  invalid: 0,
  partSize: PART_SIZE,
  startsEmpty: false,
};

export type Reaction = Readonly<{
  memory: PolicyMemory;
  /**
   * Whether the next connection needs a new relay. The old one is better, as it
   * has what was already downloaded, unless it holds what was refused.
   */
  needsNewRelay: boolean;
}> &
  (
    | Readonly<{ next: 'wait'; reason: WaitReason; delayMs: number }>
    | Readonly<{ next: 'stop'; reason: StopReason }>
  );

/** What a close code of the room means. TinyBase and browsers use 1007 for invalid data. */
export function eventOfClose(code: number | undefined, isSending: boolean): SyncEvent {
  switch (code) {
    case 4001:
      return 'revoked';
    case 4002:
      return 'dailyChanges';
    case 4003:
      return 'spaceFull';
    case 4004:
      return 'tooManyConnections';
    case 4005:
      return isSending ? 'uncheckedWhileSending' : 'unchecked';
    case 4006:
      return 'partTooLarge';
    case 1007:
    case 4007:
      return 'invalid';
    default:
      return 'noConnection';
  }
}

/** What an error that TinyBase's synchronizer reports means, by the number it starts with. */
export function eventOfError(error: unknown): SyncEvent {
  const code = error instanceof Error ? /^tinybase:(\d+)/.exec(error.message)?.[1] : undefined;
  switch (code) {
    case '3': // The room didn't answer in time.
    case '5': // The socket failed.
      return 'noConnection';
    case '15': // More than the socket may hold.
      return 'partTooLarge';
    default:
      return 'invalid';
  }
}

/** `now` is this device's clock (ms) and `random` goes from 0 to 1. */
export function react(
  memory: PolicyMemory,
  event: SyncEvent,
  { now, random }: Readonly<{ now: number; random: () => number }>,
): Reaction {
  const stop = (reason: StopReason, change: Partial<PolicyMemory> = {}): Reaction => ({
    next: 'stop',
    reason,
    memory: { ...memory, ...change },
    needsNewRelay: true,
  });
  /** `count` is how many times it had failed before. */
  const wait = (
    reason: WaitReason,
    count: number,
    change: Partial<PolicyMemory>,
    needsNewRelay = false,
    delays = RETRY_DELAYS_MS,
  ): Reaction => ({
    next: 'wait',
    reason,
    delayMs: (delays[Math.min(count, delays.length - 1)] ?? DAY) * (1 + JITTER * random()),
    memory: { ...memory, ...change },
    needsNewRelay,
  });
  const waitForTomorrow = (reason: WaitReason, change: Partial<PolicyMemory> = {}): Reaction => ({
    next: 'wait',
    reason,
    delayMs: DAY - (now % DAY) + AFTER_MIDNIGHT_MS + MIDNIGHT_JITTER_MS * random(),
    memory: { ...memory, ...change },
    needsNewRelay: false,
  });
  const failures = memory.failures + 1;
  const smallerPart = Math.max(SMALLEST_PART, Math.floor(memory.partSize / 2));

  switch (event) {
    case 'revoked':
    case 'spaceFull':
    case 'tooManyConnections':
    case 'mockRecipes':
      return stop(event);
    case 'dailyChanges':
      return memory.dailyChanges < DAILY_CHANGES_DELAYS_MS.length
        ? wait(
            event,
            memory.dailyChanges,
            { dailyChanges: memory.dailyChanges + 1 },
            false,
            DAILY_CHANGES_DELAYS_MS,
          )
        : waitForTomorrow(event, { dailyChanges: 0 });
    case 'dailyConnections':
      return waitForTomorrow(event);
    case 'uncheckedWhileSending': {
      const slow = memory.slow + 1;
      return slow === 1
        ? wait('serverBusy', memory.failures, { failures, slow })
        : wait(
            'serverBusy',
            memory.failures,
            { failures, slow, partSize: smallerPart, startsEmpty: true },
            true,
          );
    }
    case 'unchecked':
      return wait('serverBusy', memory.failures, { failures });
    case 'partTooLarge': {
      const tooLarge = memory.tooLarge + 1;
      if (tooLarge > 2) {
        return stop(event);
      }
      const partSize = tooLarge === 1 ? memory.partSize : smallerPart;
      const change = { failures, tooLarge, partSize, startsEmpty: true };
      return wait('adjusting', memory.failures, change, true);
    }
    case 'invalid':
      return memory.invalid > 0
        ? stop(event)
        : wait('adjusting', memory.failures, { failures, invalid: 1 }, true);
    case 'noConnection':
    case 'wrongClock':
      return wait(event, memory.failures, { failures });
  }
}

/**
 * Whether coming back to the app is a reason to connect now, without waiting for
 * the time of the next try. `wasAway` is whether it was hidden long enough to
 * count as opening it again. The limits of the day are not over just by that,
 * and the server asked for the other waits.
 */
export function connectsOnReturn(reason: WaitReason | StopReason, wasAway: boolean): boolean {
  switch (reason) {
    case 'wrongClock': // Perhaps the person just corrected it.
      return true;
    case 'noConnection':
    case 'spaceFull':
    case 'tooManyConnections':
    case 'partTooLarge':
    case 'invalid':
    case 'mockRecipes':
      return wasAway;
    case 'revoked':
    case 'serverBusy':
    case 'adjusting':
    case 'dailyChanges':
    case 'dailyConnections':
      return false;
  }
}
