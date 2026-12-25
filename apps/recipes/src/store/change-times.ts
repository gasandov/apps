import { getHlcFunctions } from 'tinybase';

/**
 * The times TinyBase gives to changes. Each is a text that sorts in order: the
 * instant, a counter, and the id of the store that made the change.
 */

/** How far ahead of the clock TinyBase and the sync room still accept a change. */
export const MAX_AHEAD_MS = 5 * 60_000;

/** How many characters the instant takes, at the start. */
const INSTANT_LENGTH = 7;

const [, , encodeTime, decodeTime] = getHlcFunctions('');

/** Any time from this text on is too far ahead of `now`. Only text to compare, so it is quick. */
export function firstTooFarAhead(now: number): string {
  return encodeTime(Math.floor(now) + MAX_AHEAD_MS + 1, 0).slice(0, INSTANT_LENGTH);
}

/** From when on (ms) a change with this time is accepted. */
export function acceptedFrom(time: string): number {
  const [instant] = decodeTime(time);
  return instant - MAX_AHEAD_MS;
}

/** The next possible time after this one. It doesn't come from a clock, so a wrong one can't matter. */
export function timeJustAfter(time: string): string {
  const [getNext, see] = getHlcFunctions(undefined, () => 0, Infinity);
  see(time);
  return getNext();
}
