import { es } from '@/i18n/es';

/** Days in a menu week, numbered 0 (Monday) to 6 (Sunday). */
export const DAYS_IN_WEEK = 7;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(value: number) {
  return String(value).padStart(2, '0');
}

/** A local calendar date as "YYYY-MM-DD". */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Reads a "YYYY-MM-DD" date as local midnight, or undefined if it isn't a real date. */
export function parseIsoDate(text: string): Date | undefined {
  const match = ISO_DATE.exec(text);
  if (match === null) {
    return undefined;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  // Rejects dates that roll over, such as 2026-02-30.
  return date.getMonth() === month - 1 && date.getDate() === day ? date : undefined;
}

/** True for a "YYYY-MM-DD" date that falls on a Monday, the first day of a menu week. */
export function isWeekStart(text: string): boolean {
  return parseIsoDate(text)?.getDay() === 1;
}

function addDays(date: Date, days: number): Date {
  // Through the calendar fields, so daylight saving changes don't shift the date.
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** The Monday of the week that holds `date`, as "YYYY-MM-DD". */
export function weekStartOf(date: Date): string {
  // getDay(): 0 is Sunday, which belongs to the week that started six days before.
  const daysSinceMonday = (date.getDay() + 6) % 7;
  return toIsoDate(addDays(date, -daysSinceMonday));
}

/** True when the week that starts on `weekStart` ended before the week of `today`. */
export function isPastWeek(weekStart: string, today: Date): boolean {
  // "YYYY-MM-DD" dates sort as text.
  return weekStart < weekStartOf(today);
}

/**
 * The week a tab shows once the day changes from `before` to `now`: one left on
 * "this week" follows the calendar, and so does any past week unless `keepPast`.
 */
export function weekAfterDayChange(
  shown: string,
  before: Date,
  now: Date,
  keepPast: boolean,
): string {
  return shown === weekStartOf(before) || (!keepPast && isPastWeek(shown, now))
    ? weekStartOf(now)
    : shown;
}

/** Milliseconds from `now` to just after the next local midnight. */
export function msUntilTomorrow(now: Date): number {
  // A second late, so a timer that fires a little early still lands on the new day.
  return addDays(now, 1).getTime() - now.getTime() + 1000;
}

function weekStartDate(weekStart: string): Date {
  const date = parseIsoDate(weekStart);
  if (date === undefined || date.getDay() !== 1) {
    throw new Error(`Not a week start (a Monday as YYYY-MM-DD): ${weekStart}`);
  }
  return date;
}

/** A week from a screen address: the given Monday, or the week of `today` when missing or wrong. */
export function parseWeekParam(value: unknown, today: Date): string {
  return typeof value === 'string' && isWeekStart(value) ? value : weekStartOf(today);
}

/** A day of the week from a screen address: 0 (Monday) to 6, or Monday when missing or wrong. */
export function parseDayParam(value: unknown): number {
  const day = typeof value === 'string' && value !== '' ? Number(value) : Number.NaN;
  return Number.isInteger(day) && day >= 0 && day < DAYS_IN_WEEK ? day : 0;
}

/** The week start `weeks` weeks after `weekStart` (negative for earlier weeks). */
export function addWeeks(weekStart: string, weeks: number): string {
  return toIsoDate(addDays(weekStartDate(weekStart), weeks * DAYS_IN_WEEK));
}

/** The date of `day` (0 is Monday) in the week that starts on `weekStart`. */
export function dateOfDay(weekStart: string, day: number): Date {
  return addDays(weekStartDate(weekStart), day);
}

/** Which day of the week starting `weekStart` is `today` (0 is Monday), or null if another week. */
export function dayIndexOf(weekStart: string, today: Date): number | null {
  return weekStartOf(today) === weekStart ? (today.getDay() + 6) % 7 : null;
}

/** A day's heading, e.g. "Lunes 21 de diciembre". */
export function dayLabel(weekStart: string, day: number): string {
  const date = dateOfDay(weekStart, day);
  return es.week.dayDate(
    es.week.days[day] ?? '',
    date.getDate(),
    es.week.months[date.getMonth()] ?? '',
  );
}

/** The week's dates, e.g. "21 al 27 de diciembre" or "28 de diciembre al 3 de enero de 2027". */
export function weekRangeLabel(weekStart: string, today: Date): string {
  const first = dateOfDay(weekStart, 0);
  const last = dateOfDay(weekStart, DAYS_IN_WEEK - 1);
  const month = (date: Date) => es.week.months[date.getMonth()] ?? '';
  // The year only when the week isn't entirely in the current year.
  const year =
    first.getFullYear() === today.getFullYear() && last.getFullYear() === today.getFullYear()
      ? null
      : last.getFullYear();
  return first.getMonth() === last.getMonth()
    ? es.week.range(String(first.getDate()), es.week.dayMonth(last.getDate(), month(last)), year)
    : es.week.range(
        es.week.dayMonth(first.getDate(), month(first)),
        es.week.dayMonth(last.getDate(), month(last)),
        year,
      );
}
