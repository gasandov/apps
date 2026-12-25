import { countNested, SYNC_MESSAGE_LIMITS } from '@apps/shared';
import type { CellOrUndefined } from 'tinybase';

export { countNested };

/** The cells of a record as `[time, value]`, or `[time]` for a deleted one. */
export type Cells = Readonly<Record<string, readonly [time: string, value?: CellOrUndefined]>>;

/**
 * Rows a room may write each day (UTC), so one can't use up what all rooms share (see
 * write-budget.ts). A save writes at most one row per bucket.
 */
export const DAILY_ROWS = 2_000;

/**
 * Sizes are estimates of the memory a room needs, from measurements: many small cells cost far more
 * than their text, and text is copied when a new device downloads everything. A room at the limit
 * holds about 900 full recipes (12 ingredients and 8 steps) and works within 104 of its 128 MB, even
 * if a text has an emoji or the like, which makes the whole download take double. It also stays below
 * the 16 MB that TinyBase's client accepts.
 */
const CELL_WEIGHT = 200;
const RECORD_WEIGHT = 450;
const TEXT_WEIGHT = 4;
export const MAX_ROOM = 49_500_000;
/** Records spread evenly, so only a hostile client gets here. */
export const MAX_BUCKET = 6_000_000;
/**
 * Bytes in a stored bucket: a SQL row holds 8 MB. `MAX_BUCKET` keeps it four times smaller, so this
 * is only a safety net.
 */
export const MAX_STORED = 7_500_000;
export const MAX_RECORD = 500_000;
export const MAX_MESSAGE = SYNC_MESSAGE_LIMITS.characters;
export const MAX_NESTED = SYNC_MESSAGE_LIMITS.nested;
/** Extra room for deletions and edits of what is already there, so a full space can be tidied up. */
const TIDY_MARGIN = 1.05;

/** `unchecked`: the room could not find out whether there are rows left, so try again. */
export type LimitReason = 'daily_rows' | 'too_large' | 'unchecked' | 'invalid';

/** Thrown before a change is applied. The sender keeps it on its device. */
export class RoomLimitError extends Error {
  readonly reason: LimitReason;

  constructor(reason: LimitReason) {
    super(`Change refused: ${reason}`);
    this.reason = reason;
  }
}

/**
 * Whether a message may be read at all. TinyBase can also split a long one into fragments and joins
 * them in memory, which would get around the limit, so those are refused. Unlike a fragment, a whole
 * message has a JSON array after its first line, which says who it is for.
 */
export function isReadable(message: string): boolean {
  return (
    message.length <= MAX_MESSAGE &&
    message[message.indexOf('\n') + 1] === '[' &&
    countNested(message) <= MAX_NESTED
  );
}

const encoder = new TextEncoder();
export const bytesOf = (text: string) => encoder.encode(text).length;

/** Weighs what is stored, which is JSON: there, some characters take six times their size. */
const weighJson = (value: unknown) => TEXT_WEIGHT * bytesOf(JSON.stringify(value));

export function weighCell(id: string, value: CellOrUndefined): number {
  return CELL_WEIGHT + weighJson(id) + (value === undefined ? 0 : weighJson(value));
}

/** A record without its cells. */
export function weighKey(key: string): number {
  return RECORD_WEIGHT + weighJson(key);
}

export function weighRecord(key: string, cells: Cells): number {
  return Object.entries(cells).reduce(
    (sum, [id, [, value]]) => sum + weighCell(id, value),
    weighKey(key),
  );
}

interface Sizes {
  readonly record: number;
  readonly bucket: number;
  readonly room: number;
}

/** Whether a change that adds data still fits. `tidying`: it edits or deletes, adding no new cell. */
export function fits({ record, bucket, room }: Sizes, tidying: boolean): boolean {
  const margin = tidying ? TIDY_MARGIN : 1;
  return (
    record <= MAX_RECORD * margin && bucket <= MAX_BUCKET * margin && room <= MAX_ROOM * margin
  );
}
