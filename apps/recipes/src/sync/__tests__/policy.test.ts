import { PART_SIZE } from '@/store/upload-parts';

import {
  connectsOnReturn,
  eventOfClose,
  eventOfError,
  NO_TROUBLE,
  react,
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

it.each(['revoked', 'spaceFull', 'tooManyConnections', 'mockRecipes'] as const)(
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
  // Right at midnight it is the next one, not now.
  expect(delays(after(['dailyConnections'], 0, Date.UTC(2026, 11, 26)))).toEqual([
    24 * HOUR + 5 * MINUTE,
  ]);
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

it('knows after what coming back to the app is a new chance', () => {
  const returns = (reason: Parameters<typeof connectsOnReturn>[0]) =>
    [false, true].map((wasAway) => connectsOnReturn(reason, wasAway));
  expect(returns('wrongClock')).toEqual([true, true]);
  for (const reason of ['noConnection', 'spaceFull', 'tooManyConnections', 'invalid'] as const) {
    expect(returns(reason)).toEqual([false, true]);
  }
  for (const reason of ['revoked', 'serverBusy', 'dailyChanges', 'dailyConnections'] as const) {
    expect(returns(reason)).toEqual([false, false]);
  }
});
