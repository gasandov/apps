export type AiFeature = 'chef' | 'import';

/** Everything a daily counter can count. */
export type CountedFeature = AiFeature | 'sync_create' | 'sync_join' | 'google_start';

export interface DayCount {
  readonly day: string;
  readonly count: number;
}

export interface ConsumeResult {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly state: DayCount;
}

const DEFAULT_LIMITS: Readonly<Record<AiFeature, number>> = { chef: 10, import: 3 };

/** UTC calendar day, e.g. "2026-12-20". The counter resets when this value changes. */
export function dayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Reads a limit from configuration; uses the fallback when it is missing or invalid. */
export function limitFromText(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return raw !== undefined && Number.isInteger(value) && value >= 0 ? value : fallback;
}

/** The configured limit of an AI feature, or its default. */
export function parseLimit(raw: string | undefined, feature: AiFeature): number {
  return limitFromText(raw, DEFAULT_LIMITS[feature]);
}

/** Pure counting rule: a new day starts from zero; a request over the limit is not counted. */
export function consume(
  previous: DayCount | undefined,
  today: string,
  limit: number,
): ConsumeResult {
  const count = previous?.day === today ? previous.count : 0;
  if (count >= limit) {
    return { allowed: false, remaining: 0, state: { day: today, count } };
  }
  const next = count + 1;
  return { allowed: true, remaining: limit - next, state: { day: today, count: next } };
}

/** How many requests are left today, without counting one. */
export function remainingToday(
  previous: DayCount | undefined,
  today: string,
  limit: number,
): number {
  const count = previous?.day === today ? previous.count : 0;
  return Math.max(0, limit - count);
}
