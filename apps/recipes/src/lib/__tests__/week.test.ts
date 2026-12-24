import {
  addWeeks,
  dateOfDay,
  dayIndexOf,
  dayLabel,
  isWeekStart,
  parseDayParam,
  isPastWeek,
  msUntilTomorrow,
  parseWeekParam,
  parseIsoDate,
  toIsoDate,
  weekAfterDayChange,
  weekRangeLabel,
  weekStartOf,
} from '../week';

const date = (year: number, month: number, day: number) => new Date(year, month - 1, day);

describe('toIsoDate and parseIsoDate', () => {
  it('round-trips a local date', () => {
    expect(toIsoDate(date(2026, 3, 5))).toBe('2026-03-05');
    expect(parseIsoDate('2026-03-05')).toEqual(date(2026, 3, 5));
  });

  it('rejects text that is not a real date', () => {
    expect(parseIsoDate('2026-02-30')).toBeUndefined();
    expect(parseIsoDate('2026-2-3')).toBeUndefined();
    expect(parseIsoDate('')).toBeUndefined();
  });
});

describe('weekStartOf', () => {
  it('returns the Monday of the week, which runs Monday to Sunday', () => {
    expect(weekStartOf(date(2026, 12, 21))).toBe('2026-12-21'); // Monday
    expect(weekStartOf(date(2026, 12, 24))).toBe('2026-12-21'); // Thursday
    expect(weekStartOf(date(2026, 12, 27))).toBe('2026-12-21'); // Sunday
  });

  it('crosses months and years', () => {
    expect(weekStartOf(date(2027, 1, 2))).toBe('2026-12-28');
    expect(weekStartOf(date(2026, 3, 1))).toBe('2026-02-23');
  });
});

describe('isWeekStart', () => {
  it('accepts only Mondays', () => {
    expect(isWeekStart('2026-12-21')).toBe(true);
    expect(isWeekStart('2026-12-22')).toBe(false);
    expect(isWeekStart('lunes')).toBe(false);
  });
});

describe('addWeeks and dateOfDay', () => {
  it('moves whole weeks, across years', () => {
    expect(addWeeks('2026-12-21', 1)).toBe('2026-12-28');
    expect(addWeeks('2026-12-28', 1)).toBe('2027-01-04');
    expect(addWeeks('2027-01-04', -2)).toBe('2026-12-21');
  });

  it('keeps the date across daylight saving changes', () => {
    // Clocks change on these weekends in several time zones.
    expect(addWeeks('2026-03-23', 1)).toBe('2026-03-30');
    expect(addWeeks('2026-10-19', 2)).toBe('2026-11-02');
  });

  it('gives the date of each day of the week', () => {
    expect(toIsoDate(dateOfDay('2026-12-28', 0))).toBe('2026-12-28');
    expect(toIsoDate(dateOfDay('2026-12-28', 6))).toBe('2027-01-03');
  });

  it('refuses a start that is not a Monday', () => {
    expect(() => addWeeks('2026-12-22', 1)).toThrow('Not a week start');
  });
});

describe('dayIndexOf', () => {
  it('finds today in its week, Monday first', () => {
    expect(dayIndexOf('2026-12-21', date(2026, 12, 21))).toBe(0);
    expect(dayIndexOf('2026-12-21', date(2026, 12, 27))).toBe(6);
  });

  it('is null for another week', () => {
    expect(dayIndexOf('2026-12-28', date(2026, 12, 27))).toBeNull();
  });
});

describe('screen address params', () => {
  const today = date(2026, 12, 19);

  it('keeps a valid week and falls back to the current week', () => {
    expect(parseWeekParam('2026-12-28', today)).toBe('2026-12-28');
    expect(parseWeekParam('2026-12-29', today)).toBe('2026-12-14');
    expect(parseWeekParam(undefined, today)).toBe('2026-12-14');
    expect(parseWeekParam(['2026-12-28'], today)).toBe('2026-12-14');
  });

  it('keeps a valid day and falls back to Monday', () => {
    expect(parseDayParam('6')).toBe(6);
    expect(parseDayParam('0')).toBe(0);
    expect(parseDayParam('7')).toBe(0);
    expect(parseDayParam('2.5')).toBe(0);
    expect(parseDayParam('')).toBe(0);
    expect(parseDayParam(undefined)).toBe(0);
  });
});

describe('isPastWeek', () => {
  it('is true only before the week of today', () => {
    const today = date(2026, 12, 24);
    expect(isPastWeek('2026-12-14', today)).toBe(true);
    expect(isPastWeek('2026-12-21', today)).toBe(false);
    expect(isPastWeek('2026-12-28', today)).toBe(false);
  });

  it('changes on Monday, not on Sunday', () => {
    expect(isPastWeek('2026-12-21', date(2026, 12, 27))).toBe(false);
    expect(isPastWeek('2026-12-21', date(2026, 12, 28))).toBe(true);
  });

  it('compares across years', () => {
    expect(isPastWeek('2026-12-28', date(2027, 1, 3))).toBe(false);
    expect(isPastWeek('2026-12-28', date(2027, 1, 4))).toBe(true);
  });
});

describe('weekAfterDayChange', () => {
  const sunday = date(2026, 12, 27);
  const monday = date(2026, 12, 28);

  it('moves "this week" along with the calendar', () => {
    expect(weekAfterDayChange('2026-12-21', sunday, monday, true)).toBe('2026-12-28');
    expect(weekAfterDayChange('2026-12-21', sunday, monday, false)).toBe('2026-12-28');
  });

  it('keeps "this week" while the week lasts', () => {
    expect(weekAfterDayChange('2026-12-21', date(2026, 12, 26), sunday, true)).toBe('2026-12-21');
  });

  it('keeps a future week', () => {
    expect(weekAfterDayChange('2027-01-04', sunday, monday, true)).toBe('2027-01-04');
    expect(weekAfterDayChange('2027-01-04', sunday, monday, false)).toBe('2027-01-04');
  });

  it('keeps a past week only when asked to', () => {
    expect(weekAfterDayChange('2026-12-14', sunday, monday, true)).toBe('2026-12-14');
    expect(weekAfterDayChange('2026-12-14', sunday, monday, false)).toBe('2026-12-28');
  });
});

describe('msUntilTomorrow', () => {
  it('ends just after midnight', () => {
    expect(msUntilTomorrow(new Date(2026, 11, 27, 23, 59, 0))).toBe(61_000);
    const now = new Date(2026, 11, 31, 8, 30);
    expect(toIsoDate(new Date(now.getTime() + msUntilTomorrow(now)))).toBe('2027-01-01');
  });
});

describe('labels', () => {
  const today = date(2026, 12, 19);

  it('names a day with its date', () => {
    expect(dayLabel('2026-12-21', 0)).toBe('Lunes 21 de diciembre');
    expect(dayLabel('2026-12-28', 6)).toBe('Domingo 3 de enero');
  });

  it('shows a week in one month', () => {
    expect(weekRangeLabel('2026-12-21', today)).toBe('Del 21 al 27 de diciembre');
  });

  it('shows both months when the week spans two', () => {
    expect(weekRangeLabel('2026-11-30', today)).toBe('Del 30 de noviembre al 6 de diciembre');
  });

  it('adds the year only when the week leaves the current year', () => {
    expect(weekRangeLabel('2026-12-28', today)).toBe('Del 28 de diciembre al 3 de enero de 2027');
    expect(weekRangeLabel('2027-01-04', today)).toBe('Del 4 al 10 de enero de 2027');
  });
});
