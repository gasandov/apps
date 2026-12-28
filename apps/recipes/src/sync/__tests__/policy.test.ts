import { PART_SIZE } from '@/store/upload-parts';

import {
  afterAsking,
  afterConnection,
  connectsOnReturn,
  eventOfClose,
  eventOfError,
  NO_TROUBLE,
  react,
  type PolicyMemory,
  type Reaction,
  type SyncEvent,
} from '../policy';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** 18:00 UTC. */
const NOW = Date.UTC(2026, 11, 25, 18);

/** What happens after each of these events, one after another. */
function after(events: readonly SyncEvent[], random = 0, now = NOW): Reaction[] {
  let memory = NO_TROUBLE;
  return events.map((event) => {
    const reaction = react(memory, event, { now, random: () => random });
    ({ memory } = reaction);
    return reaction;
  });
}
const repeat = (event: SyncEvent, times: number) => Array.from({ length: times }, () => event);
const delays = (reactions: readonly Reaction[]) =>
  reactions.map((reaction) => (reaction.next === 'wait' ? reaction.delayMs : 'stop'));

it.each([
  [4001, 'revoked'],
  [4002, 'dailyChanges'],
  [4003, 'spaceFull'],
  [4004, 'tooManyConnections'],
  [4005, 'unchecked'],
  [4006, 'partTooLarge'],
  [4007, 'invalid'],
  [4008, 'spaceDeleted'],
  [1007, 'invalid'],
  [1000, 'noConnection'],
  [1006, 'noConnection'],
  [1011, 'noConnection'],
  [4999, 'noConnection'],
  [undefined, 'noConnection'],
] as const)('reads the close code %s as %s', (code, event) => {
  expect(eventOfClose(code, false)).toBe(event);
  expect(eventOfClose(code, true)).toBe(code === 4005 ? 'uncheckedWhileSending' : event);
});

it.each([
  [new Error('tinybase:3:S.x'), 'noConnection'],
  [new Error('tinybase:5'), 'noConnection'],
  [new Error('tinybase:14'), 'invalid'],
  [new Error('tinybase:15:socket'), 'partTooLarge'],
  [new Error('tinybase:18'), 'invalid'],
  [new TypeError('other'), 'invalid'],
  [undefined, 'invalid'],
] as const)('reads the error %s as %s', (error, event) => {
  expect(eventOfError(error)).toBe(event);
});

it.each(['revoked', 'spaceDeleted', 'spaceFull', 'tooManyConnections', 'mockRecipes'] as const)(
  'stops at once after "%s"',
  (event) => {
    expect(after([event])).toMatchObject([{ next: 'stop', reason: event, needsNewRelay: true }]);
  },
);

it.each(['noConnection', 'wrongClock', 'unchecked'] as const)(
  'waits longer each time after "%s", and never gives up',
  (event) => {
    const reactions = after(repeat(event, 7));
    const minutes = [2 * MINUTE, 10 * MINUTE, 30 * MINUTE, 30 * MINUTE, 30 * MINUTE];
    expect(delays(reactions)).toEqual([5 * SECOND, 30 * SECOND, ...minutes]);
    expect(reactions.some(({ needsNewRelay }) => needsNewRelay)).toBe(false);
    expect(reactions.at(-1)?.memory.partSize).toBe(PART_SIZE);
  },
);

it('adds some more to each wait, never less', () => {
  expect(delays(after(repeat('noConnection', 5), 1))).toEqual([
    6.5 * SECOND,
    39 * SECOND,
    2.6 * MINUTE,
    13 * MINUTE,
    39 * MINUTE,
  ]);
});

it('tries twice after 4002 and then the next day, again and again', () => {
  const nextDay = 6 * HOUR + 5 * MINUTE;
  expect(delays(after(repeat('dailyChanges', 6)))).toEqual([
    5 * SECOND,
    60 * SECOND,
    nextDay,
    5 * SECOND,
    60 * SECOND,
    nextDay,
  ]);
  expect(delays(after(['dailyConnections'], 1))).toEqual([nextDay + 10 * MINUTE]);
  // Right after midnight the server may still be in the last day: it waits minutes, not a day.
  const midnight = Date.UTC(2026, 11, 26);
  const waitAt = (time: number) => delays(after(['dailyConnections'], 0, time));
  expect(waitAt(midnight)).toEqual([5 * MINUTE]);
  expect(waitAt(midnight + 2 * MINUTE)).toEqual([3 * MINUTE]);
  expect(waitAt(midnight + 5 * MINUTE)).toEqual([24 * HOUR]);
});

it('sends smaller parts from the second 4005 during an exchange, but not too small', () => {
  const reactions = after(repeat('uncheckedWhileSending', 6));
  expect(reactions.map(({ memory }) => memory.partSize)).toEqual([
    800_000, 400_000, 200_000, 100_000, 100_000, 100_000,
  ]);
  expect(reactions.map(({ needsNewRelay }) => needsNewRelay)).toEqual([
    false,
    ...Array.from({ length: 5 }, () => true),
  ]);
  expect(reactions.map(({ memory }) => memory.startsEmpty)[1]).toBe(true);
  expect(delays(reactions).slice(0, 3)).toEqual([5 * SECOND, 30 * SECOND, 2 * MINUTE]);
});

it('goes in parts after 4006, then in halves, and then stops', () => {
  expect(after(repeat('partTooLarge', 3))).toMatchObject([
    { next: 'wait', needsNewRelay: true, memory: { partSize: PART_SIZE, startsEmpty: true } },
    { next: 'wait', needsNewRelay: true, memory: { partSize: PART_SIZE / 2, startsEmpty: true } },
    { next: 'stop', reason: 'partTooLarge' },
  ]);
});

describe('a room that never has the same as the relay', () => {
  it('gets one empty relay a day, and then full ones, less and less often', () => {
    const reactions = after(repeat('notConfirmed', 3));
    expect(reactions).toMatchObject([
      { next: 'wait', reason: 'adjusting', needsNewRelay: true, memory: { startsEmpty: true } },
      { needsNewRelay: true, memory: { startsEmpty: false } },
      { needsNewRelay: true, memory: { startsEmpty: false } },
    ]);
    expect(delays(reactions)).toEqual([5 * SECOND, 30 * SECOND, 2 * MINUTE]);

    const { memory = NO_TROUBLE } = reactions.at(-1) ?? {};
    const nextAt = (now: number) => react(memory, 'notConfirmed', { now, random: () => 0 });
    expect(nextAt(NOW + 23 * HOUR).memory.startsEmpty).toBe(false);
    expect(nextAt(NOW + 24 * HOUR).memory.startsEmpty).toBe(true);
    // The clock was a day ahead, and someone set it.
    expect(nextAt(NOW - 24 * HOUR).memory.startsEmpty).toBe(true);
  });

  it('keeps the relay that is being filled in parts', () => {
    const [, , last] = after(['notConfirmed', 'partTooLarge', 'notConfirmed']);
    expect(last).toMatchObject({ needsNewRelay: false, memory: { startsEmpty: true } });
  });

  it('is not forgotten with the refusals, nor when the person asks to try', () => {
    const [{ memory = NO_TROUBLE } = {}] = after(['notConfirmed']);
    const kept = { ...NO_TROUBLE, startsEmpty: true, emptiedAt: NOW };
    expect(afterConnection(memory, 30 * MINUTE, NOW)).toEqual(kept);
    expect(afterAsking(memory)).toEqual(kept);
    // Other reasons to start empty are.
    const [other] = after(['partTooLarge']);
    expect(afterAsking(other?.memory ?? memory)).toEqual(NO_TROUBLE);
  });
});

it('tries once more after something invalid', () => {
  expect(after(repeat('invalid', 2))).toMatchObject([
    { next: 'wait', needsNewRelay: true },
    { next: 'stop', reason: 'invalid' },
  ]);
});

it('waits longer also when the failures are of different kinds', () => {
  expect(delays(after(['noConnection', 'unchecked', 'invalid', 'partTooLarge']))).toEqual([
    5 * SECOND,
    30 * SECOND,
    2 * MINUTE,
    10 * MINUTE,
  ]);
});

it('waits short again after a drop, whatever was refused before, but not for the next refusal', () => {
  expect(delays(after(['unchecked', 'unchecked', 'noConnection', 'unchecked']))).toEqual([
    5 * SECOND,
    30 * SECOND,
    5 * SECOND,
    10 * MINUTE,
  ]);
});

describe('what is forgotten', () => {
  const memory: PolicyMemory = {
    failures: 4,
    earlyTries: 3,
    refusals: 2,
    dailyChanges: 1,
    slow: 2,
    tooLarge: 1,
    invalid: 1,
    refusedAt: NOW,
    goodMs: 0,
    partSize: 400_000,
    startsEmpty: true,
  };

  it('is nothing after a connection that did not last', () => {
    expect(afterConnection(memory, MINUTE - 1, NOW)).toEqual({ ...memory, goodMs: MINUTE - 1 });
  });

  it('is only the network after a good minute', () => {
    expect(afterConnection(memory, MINUTE, NOW)).toEqual({
      ...memory,
      failures: 0,
      earlyTries: 0,
      goodMs: MINUTE,
    });
  });

  it('is everything after half an hour in all, also the size of the parts', () => {
    let last = memory;
    for (let count = 0; count < 29; count++) {
      last = afterConnection(last, MINUTE, NOW);
    }
    expect(last).toMatchObject({ refusals: 2, partSize: 400_000 });
    expect(afterConnection(last, MINUTE, NOW)).toEqual(NO_TROUBLE);
    // A new refusal starts that time again.
    const { memory: refused } = react(last, 'unchecked', { now: NOW, random: () => 0 });
    expect(afterConnection(refused, MINUTE, NOW)).toMatchObject({ refusals: 3, goodMs: MINUTE });
  });

  it('is what was refused a day ago, but not a network that still fails', () => {
    expect(afterConnection(memory, 0, NOW + 23 * HOUR)).toEqual(memory);
    expect(afterConnection(memory, 0, NOW + 24 * HOUR)).toEqual({
      ...NO_TROUBLE,
      failures: 4,
      earlyTries: 3,
    });
  });
});

describe('coming back to the app', () => {
  const nothing = {
    wasAway: false,
    cameOnline: false,
    clockMoved: false,
    isAnotherDay: false,
    leftMs: 10 * SECOND,
    earlyTries: 0,
  };
  const connects = (reason: Parameters<typeof connectsOnReturn>[0]) =>
    [
      {},
      { wasAway: true },
      { cameOnline: true },
      { clockMoved: true },
      { isAnotherDay: true },
      { leftMs: MINUTE },
      { leftMs: MINUTE, earlyTries: 10 },
    ].flatMap((change) =>
      connectsOnReturn(reason, { ...nothing, ...change }) ? [Object.keys(change).join('+')] : [],
    );

  it.each([
    ['wrongClock', ['wasAway', 'clockMoved']],
    ['noConnection', ['wasAway', 'cameOnline', 'leftMs']],
    ['dailyConnections', ['isAnotherDay']],
    ['spaceFull', ['wasAway']],
    ['tooManyConnections', ['wasAway']],
    ['partTooLarge', ['wasAway']],
    ['invalid', ['wasAway']],
    ['mockRecipes', ['wasAway']],
    ['revoked', []],
    ['spaceDeleted', []],
    ['serverBusy', []],
    ['adjusting', []],
    ['dailyChanges', []],
  ] as const)('after "%s" connects because of %j', (reason, changes) => {
    expect(connects(reason)).toEqual(changes);
  });
});
