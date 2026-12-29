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
  return instantOf(now + MAX_AHEAD_MS + 1);
}

/** The instant (ms) of a time. */
export function msOf(time: string): number {
  const [instant] = decodeTime(time);
  return instant;
}

/** From when on (ms) a change with this time is accepted. */
export function acceptedFrom(time: string): number {
  return msOf(time) - MAX_AHEAD_MS;
}

/** How every time from this moment on starts, or is greater than. Only text to compare. */
export function instantOf(now: number): string {
  return encodeTime(Math.floor(now), 0).slice(0, INSTANT_LENGTH);
}

/**
 * The first time of an instant, the same on every device. For what was written at
 * a known moment, such as a recipe of a backup.
 *
 * `content` says what was written, and takes the place of the store's id. Two devices
 * must never give the same time to different values: nothing would settle it, and the
 * one whose value the server doesn't take would ask it again and again.
 */
export function timeOf(ms: number, content = ''): string {
  const [, , encode] = getHlcFunctions(content);
  return encode(Math.floor(ms), 0);
}

/**
 * The next possible time after this one, or `now` if that is later. Without `now`
 * it doesn't come from a clock, so a wrong one can't matter.
 */
export function timeJustAfter(time: string, now = 0): string {
  const [getNext, see] = getHlcFunctions(undefined, () => Math.floor(now), Infinity);
  see(time);
  return getNext();
}
