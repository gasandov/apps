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
/** A connection that goes on this long after a finished exchange means that the network is fine. */
export const GOOD_CONNECTION_MS = MINUTE;
/**
 * How much of that, in one connection or several, means that what was refused is
 * over. As long as the longest wait, so a device that is always refused again
 * after that doesn't try more often than one that waits.
 */
export const GOOD_TIME_MS = 30 * MINUTE;
/** On return without a network, a wait that ends sooner than this is left to end. */
const SHORT_WAIT_MS = 30 * SECOND;
/** How many times coming back quickly may cut a wait short, until a connection is good again. */
const MAX_EARLY_TRIES = 10;
/** Smaller parts would spend the rows that a space may write per day. */
export const SMALLEST_PART = 100_000;
/** Up to this much is added to every wait, so that devices and tabs don't all come back at once. */
const JITTER = 0.3;
/** After midnight, as the clock may be some minutes wrong. */
const AFTER_MIDNIGHT_MS = 5 * MINUTE;
const MIDNIGHT_JITTER_MS = 10 * MINUTE;

export type SyncEvent =
  | 'revoked'
  /** Someone deleted all that the cloud had of the space. */
  | 'spaceDeleted'
  /** The space, or all of them together, wrote all they may today. */
  | 'dailyChanges'
  | 'spaceFull'
  | 'tooManyConnections'
  /** The room could not check something or got no answer in time, while nothing was being sent. */
  | 'unchecked'
  /** The same during an exchange: this device may be too slow for parts of this size. */
  | 'uncheckedWhileSending'
  | 'partTooLarge'
  /** The room answers, but never has the same as the relay. For example, a tie (see `NotConfirmedError`). */
  | 'notConfirmed'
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
  | 'revoked'
  | 'spaceDeleted'
  | 'spaceFull'
  | 'tooManyConnections'
  | 'partTooLarge'
  | 'invalid'
  | 'mockRecipes';

/** What the policy remembers between connections, while the app is open. */
export type PolicyMemory = Readonly<{
  /** Connections lost, or not made, in a row. */
  failures: number;
  /** Times that coming back quickly cut a wait short. */
  earlyTries: number;
  /** What the room refused, until it is forgotten all at once (see `afterConnection`). */
  refusals: number;
  dailyChanges: number;
  slow: number;
  tooLarge: number;
  invalid: number;
  /** When the last one was (ms), and the good time since. */
  refusedAt: number;
  goodMs: number;
  /** The size of the next parts (characters). */
  partSize: number;
  /** Whether a new relay connects empty, so that all that is missing in the server goes in parts. */
  startsEmpty: boolean;
  /** When a relay last started empty because of `notConfirmed` (ms). */
  emptiedAt?: number;
}>;

const NO_REFUSALS = {
  refusals: 0,
  dailyChanges: 0,
  slow: 0,
  tooLarge: 0,
  invalid: 0,
  refusedAt: 0,
  goodMs: 0,
  partSize: PART_SIZE,
  startsEmpty: false,
};

export const NO_TROUBLE: PolicyMemory = { failures: 0, earlyTries: 0, ...NO_REFUSALS };

/**
 * Nothing that was refused, but a relay that starts empty because of `notConfirmed`
 * goes on doing so: what caused it is still in the saved store.
 */
const forgetRefusals = ({ emptiedAt, startsEmpty }: PolicyMemory) => ({
  ...NO_REFUSALS,
  startsEmpty: startsEmpty && emptiedAt !== undefined,
});

/** What to remember when the person asks to try now. */
export const afterAsking = (memory: PolicyMemory): PolicyMemory => ({
  ...NO_TROUBLE,
  ...forgetRefusals(memory),
  emptiedAt: memory.emptiedAt,
});

/**
 * What to remember once a connection ended, or before a new one. `goodMs` is how
 * long it went on after its first finished exchange.
 *
 * Failures of the network are forgotten after a good minute. Refusals need more,
 * or a device that works for a while and is then refused would go on forever:
 * half an hour of good time since the last one, or a whole day. The size of the
 * parts goes back to normal with them.
 */
export function afterConnection(memory: PolicyMemory, goodMs: number, now: number): PolicyMemory {
  const totalMs = memory.goodMs + goodMs;
  const isOver = totalMs >= GOOD_TIME_MS || now - memory.refusedAt >= DAY;
  return {
    ...memory,
    ...(goodMs >= GOOD_CONNECTION_MS ? { failures: 0, earlyTries: 0 } : {}),
    ...(isOver ? forgetRefusals(memory) : { goodMs: totalMs }),
  };
}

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
    case 4008:
      return 'spaceDeleted';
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
  const delayAfter = (count: number, delays: readonly number[] = RETRY_DELAYS_MS) =>
    (delays[Math.min(count, delays.length - 1)] ?? DAY) * (1 + JITTER * random());
  const wait = (
    reason: WaitReason,
    delayMs: number,
    change: Partial<PolicyMemory> = {},
    needsNewRelay = false,
  ): Reaction => ({
    next: 'wait',
    reason,
    delayMs,
    memory: { ...memory, ...change },
    needsNewRelay,
  });
  const refused = { refusals: memory.refusals + 1, refusedAt: now, goodMs: 0 };
  const refusedDelay = () => delayAfter(memory.failures + memory.refusals);
  /** The day ends for both at the same time (see `dayOf`): right after midnight, it is still the last one. */
  const untilTomorrow = () =>
    DAY - ((now - AFTER_MIDNIGHT_MS) % DAY) + MIDNIGHT_JITTER_MS * random();
  const smallerPart = Math.max(SMALLEST_PART, Math.floor(memory.partSize / 2));

  switch (event) {
    case 'revoked':
    case 'spaceDeleted':
    case 'spaceFull':
    case 'tooManyConnections':
    case 'mockRecipes':
      return stop(event);
    case 'dailyChanges': {
      const { dailyChanges } = memory;
      const isLast = dailyChanges >= DAILY_CHANGES_DELAYS_MS.length;
      return wait(
        event,
        isLast ? untilTomorrow() : delayAfter(dailyChanges, DAILY_CHANGES_DELAYS_MS),
        { ...refused, dailyChanges: isLast ? 0 : dailyChanges + 1 },
      );
    }
    case 'dailyConnections':
      return wait(event, untilTomorrow());
    case 'uncheckedWhileSending': {
      const slow = memory.slow + 1;
      const change = { ...refused, slow };
      return slow === 1
        ? wait('serverBusy', refusedDelay(), change)
        : wait(
            'serverBusy',
            refusedDelay(),
            { ...change, partSize: smallerPart, startsEmpty: true },
            true,
          );
    }
    case 'unchecked':
      return wait('serverBusy', refusedDelay(), refused);
    case 'partTooLarge': {
      const tooLarge = memory.tooLarge + 1;
      if (tooLarge > 2) {
        return stop(event, refused);
      }
      const partSize = tooLarge === 1 ? memory.partSize : smallerPart;
      const change = { ...refused, tooLarge, partSize, startsEmpty: true };
      return wait('adjusting', refusedDelay(), change, true);
    }
    case 'notConfirmed': {
      // Empty, it gets the room's side of a tie, which the copy then leaves alone, and all the
      // rest goes up. That downloads everything, so only once a day while the app stays open.
      const { emptiedAt } = memory;
      if (emptiedAt === undefined || Math.abs(now - emptiedAt) >= DAY) {
        const change = { ...refused, startsEmpty: true, emptiedAt: now };
        return wait('adjusting', refusedDelay(), change, true);
      }
      // It wasn't enough. A relay filled before it connects at least sends what is new as it
      // starts, unless that has to go in parts.
      return memory.slow + memory.tooLarge > 0
        ? wait('adjusting', refusedDelay(), refused)
        : wait('adjusting', refusedDelay(), { ...refused, startsEmpty: false }, true);
    }
    case 'invalid':
      return memory.invalid > 0
        ? stop(event, refused)
        : wait('adjusting', refusedDelay(), { ...refused, invalid: 1 }, true);
    case 'noConnection':
    case 'wrongClock':
      return wait(event, delayAfter(memory.failures), { failures: memory.failures + 1 });
  }
}

/** What changed while the app was hidden. */
export type OnReturn = Readonly<{
  /** It was hidden long enough to count as opening it again. */
  wasAway: boolean;
  /** The browser said meanwhile that the network is back. */
  cameOnline: boolean;
  /** Someone set this device's clock since the last try. */
  clockMoved: boolean;
  /** The day (UTC) of the last try is over. */
  isAnotherDay: boolean;
  /** What is left of the wait (ms). */
  leftMs: number;
  earlyTries: number;
}>;

/**
 * Whether coming back to the app is a reason to connect now, without waiting for
 * the time of the next try. Switching quickly between apps must not use up the
 * attempts of the day, and the server asked for the waits that it doesn't cut short.
 */
export function connectsOnReturn(reason: WaitReason | StopReason, change: OnReturn): boolean {
  switch (reason) {
    case 'wrongClock':
      return change.wasAway || change.clockMoved;
    case 'noConnection':
      // Phones don't say when the network returns, and people leave the app to turn it on.
      return (
        change.wasAway ||
        change.cameOnline ||
        (change.leftMs > SHORT_WAIT_MS && change.earlyTries < MAX_EARLY_TRIES)
      );
    case 'dailyConnections':
      return change.isAnotherDay;
    case 'spaceFull':
    case 'tooManyConnections':
    case 'partTooLarge':
    case 'invalid':
    case 'mockRecipes':
      return change.wasAway;
    case 'revoked':
    case 'spaceDeleted':
    case 'serverBusy':
    case 'adjusting':
    case 'dailyChanges':
      return false;
  }
}

/** Which day of the limits a time (ms) is in. It changes when `react` thinks that midnight is over. */
export const dayOf = (time: number) => Math.floor((time - AFTER_MIDNIGHT_MS) / DAY);
