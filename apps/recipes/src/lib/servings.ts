export const MIN_SERVINGS = 1;
export const MAX_SERVINGS = 99;

/**
 * Servings from a screen address (e.g. a menu dish's 6), kept between 1 and
 * 99, or `fallback` when missing or not a number.
 */
export function parseServingsParam(value: unknown, fallback: number): number {
  const servings = typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return stepServings(Number.isFinite(servings) ? servings : fallback, 0);
}

/** Adds `step` servings (negative to remove), kept between 1 and 99 whole servings. */
export function stepServings(servings: number, step: number): number {
  return Math.min(MAX_SERVINGS, Math.max(MIN_SERVINGS, Math.round(servings + step)));
}

/** What a dish is cooked for: its servings on every day it is eaten, up to 99. */
export function batchServings({ servings, days }: Readonly<{ servings: number; days: number }>) {
  return Math.min(MAX_SERVINGS, servings * days);
}
