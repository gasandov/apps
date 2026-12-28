import {
  type ClockReading,
  clockToText,
  daysLeft,
  type DeletionClock,
  expiredRecipes,
  lookAtClock,
  NEW_CLOCK,
  parseClock,
} from '../deletion-clock';
import { randomFrom } from './helpers';

const DAY = 24 * 60 * 60_000;
const START = Date.UTC(2026, 11, 1);

type Look = Readonly<{ day: number; space?: string }>;
type Mark = Readonly<{ id: string; deletedAt: number }>;

const A: Mark = { id: 'a', deletedAt: START };
const reading = ({ day, ...rest }: Look): ClockReading => ({ now: START + day * DAY, ...rest });
/** Looks on each of these days, with the same recipes deleted. */
function look(looks: readonly Look[], marks: readonly Mark[] = [A], clock = NEW_CLOCK) {
  return looks.reduce<DeletionClock>(
    (before, one) => parseClock(clockToText(lookAtClock(before, marks, reading(one)))),
    clock,
  );
}
const everyDay = (from: number, to: number): Look[] =>
  Array.from({ length: to - from + 1 }, (_day, index) => ({ day: from + index }));

describe('a device that does not sync', () => {
  it('deletes after 60 days, and not before, nor after the 30 that the app promises', () => {
    for (const day of [29, 30, 31, 59]) {
      expect(expiredRecipes(look(everyDay(0, day)))).toEqual([]);
    }
    expect(expiredRecipes(look(everyDay(0, 60)))).toEqual(['a']);
    const eachWeek = [0, 7, 14, 21, 28, 35, 42, 49, 56, 60].map((day) => ({ day }));
    expect(expiredRecipes(look(eachWeek))).toEqual(['a']);
  });

  it.each([8, 31, 61, 400, 40_000])(
    'does not count %i days at once, as a clock that jumps',
    (jump) => {
      const jumped = look([{ day: 0 }, { day: 1 }, { day: jump + 1 }]);
      expect(expiredRecipes(jumped)).toEqual([]);
      expect(jumped.counted).toBe(DAY);
      // The clock stays wrong: it still takes the 59 days that were left.
      expect(expiredRecipes(look(everyDay(jump + 2, jump + 59), [A], jumped))).toEqual([]);
      expect(expiredRecipes(look(everyDay(jump + 2, jump + 60), [A], jumped))).toEqual(['a']);
      // Or it is put right: nothing counts until it gets again to where it was, so it stays longer.
      const right = look(everyDay(1, 5), [A], jumped);
      expect(right.counted).toBe(DAY);
      expect(expiredRecipes(right)).toEqual([]);
    },
  );

  it('is not fooled by a clock that goes back and forth', () => {
    const days = Array.from({ length: 20 }, (_day, index) => ({ day: index % 2 === 0 ? 1 : 7 }));
    const clock = look(days);
    expect(clock.counted).toBe(6 * DAY);
    // With a date from long ago, only the count protects it.
    expect(expiredRecipes(look(days, [{ id: 'a', deletedAt: 1 }]))).toEqual([]);
  });

  it('counts from when it saw it deleted, if the date is from a clock that was behind', () => {
    const old = [{ id: 'a', deletedAt: Date.UTC(1990, 0) }];
    expect(expiredRecipes(look(everyDay(0, 59), old))).toEqual([]);
    expect(expiredRecipes(look(everyDay(0, 60), old))).toEqual(['a']);
  });

  it('waits for the 60 days of the date too, if its clock was some days ahead', () => {
    const ahead = [{ id: 'a', deletedAt: START + 10 * DAY }];
    expect(expiredRecipes(look(everyDay(0, 69), ahead))).toEqual([]);
    expect(expiredRecipes(look(everyDay(0, 70), ahead))).toEqual(['a']);
  });

  it('does not keep for years what was deleted with a clock that was ahead', () => {
    const future = [{ id: 'a', deletedAt: Date.UTC(2040, 0) }];
    expect(expiredRecipes(look(everyDay(0, 59), future))).toEqual([]);
    expect(expiredRecipes(look(everyDay(0, 60), future))).toEqual(['a']);
  });

  it('starts again if it was recovered and deleted again', () => {
    const before = look(everyDay(0, 20));
    const again = [{ id: 'a', deletedAt: START + 20 * DAY }];
    expect(expiredRecipes(look(everyDay(21, 80), again, before))).toEqual([]);
    expect(expiredRecipes(look(everyDay(21, 81), again, before))).toEqual(['a']);
  });
});

describe('a device in a space', () => {
  const server = (...days: number[]) => days.map((day) => ({ day, space: 'one' }));

  it('trusts the clock of the server, however long it was closed', () => {
    expect(expiredRecipes(look(server(0, 59.9)))).toEqual([]);
    expect(expiredRecipes(look(server(0, 60)))).toEqual(['a']);
  });

  it('gives 60 days to what it has just seen, however old its date is', () => {
    expect(expiredRecipes(look(server(70)))).toEqual([]);
    expect(expiredRecipes(look(server(70, 129)))).toEqual([]);
    expect(expiredRecipes(look(server(70, 130)))).toEqual(['a']);
  });

  it('does not count a long time since its own clock said something', () => {
    expect(expiredRecipes(look([{ day: -20_000 }, ...server(61)]))).toEqual([]);
    expect(expiredRecipes(look([{ day: 0 }, ...server(61, 120)]))).toEqual([]);
    expect(expiredRecipes(look([{ day: 0 }, ...server(61, 121)]))).toEqual(['a']);
  });

  it('deletes nothing by its own clock after leaving, and starts from zero if it joins again', () => {
    const left = look([...server(0, 20), ...everyDay(21, 90)]);
    expect(expiredRecipes(left)).toEqual([]);
    const again = (...days: number[]) => days.map((day) => ({ day, space: 'one again' }));
    expect(expiredRecipes(look(again(91), [A], left))).toEqual([]);
    expect(expiredRecipes(look(again(91, 150), [A], left))).toEqual([]);
    expect(expiredRecipes(look(again(91, 151), [A], left))).toEqual(['a']);
  });

  it('does not count the days before it was in any, as with the recipes of a backup', () => {
    const alone = look(everyDay(0, 59));
    expect(expiredRecipes(look(server(61), [A], alone))).toEqual([]);
    expect(expiredRecipes(look(server(61, 121), [A], alone))).toEqual(['a']);
  });

  it('starts from zero in another space, also with no look in between', () => {
    const before = look(server(0, 59));
    const other = (...days: number[]) => days.map((day) => ({ day, space: 'other' }));
    expect(expiredRecipes(look(other(61), [A], before))).toEqual([]);
    expect(expiredRecipes(look(other(61, 120), [A], before))).toEqual([]);
    expect(expiredRecipes(look(other(61, 121), [A], before))).toEqual(['a']);
  });
});

it('never deletes in less than 60 days, however a clock jumps by more than a week', () => {
  const random = randomFrom(7);
  let deleted = 0;
  for (let round = 0; round < 300; round++) {
    let clock = NEW_CLOCK;
    let ahead = 0;
    let day = 0;
    const jumps = [5 + random(20), 5 + random(20)];
    for (; day < 130; day++) {
      ahead += jumps.includes(day) ? (random(2) === 0 ? 1 : -1) * (9 + random(500)) : 0;
      clock = look([{ day: day + ahead }], [A], clock);
      if (expiredRecipes(clock).length > 0) {
        deleted++;
        break;
      }
    }
    expect([round, day >= 60]).toEqual([round, true]);
  }
  expect(deleted).toBeGreaterThan(100);
});

it('starts from zero, as one that may have synced, if its memory is damaged', () => {
  expect(parseClock(null)).toEqual(NEW_CLOCK);
  const good = clockToText(look(everyDay(0, 3)));
  const wrongCount = good.replace(/"counted":\d+/, '"counted":"x"');
  for (const text of ['', '{', '[]', '{"last":{}}', wrongCount]) {
    expect(parseClock(text)).toEqual({ ...NEW_CLOCK, hasSynced: true });
  }
  expect(parseClock(good.replace('"a"', '5')).seen.size).toBe(0);
});

it.each([
  [0, 30],
  [0.1, 30],
  [1, 29],
  [29.5, 1],
  [30, 0],
  [59, 0],
  [400, 0],
  [-0.9, 30],
  [-2, undefined],
  [-500, undefined],
])('%f days after its date, the promised days left are %s', (day, left) => {
  expect(daysLeft(START, START + day * DAY)).toBe(left);
});
