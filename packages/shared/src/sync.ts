/** TinyBase makes longer ids for its own messages, so no other message has this one. */
const PING_ID = 'p';

/**
 * How the app tells its sync room that a connection is alive. The room answers by itself, even while
 * it sleeps, so a ping costs nothing on Cloudflare. Both texts must be exactly these.
 */
export const SYNC_PING = {
  /** The id of both messages. */
  id: PING_ID,
  /** A TinyBase message: "what are your hashes?". If a room ever read it, it would just answer. */
  request: `\n["${PING_ID}",1,""]`,
  /**
   * The answer to a question TinyBase's client never asked, so it ignores it. It looks like the
   * hashes of an empty space: whoever reads those must skip it, by its `id`.
   */
  reply: `S\n["${PING_ID}",0,[0,0]]`,
  /** How often a connected app sends one. */
  everyMs: 30_000,
  /**
   * How long without a ping or a message until a connection counts as lost: three pings may fail or
   * come late. A lost one is only closed when its device needs the place for a new one.
   */
  lostAfterMs: 120_000,
} as const;

/** Sample recipes and their rows have ids that start with this. The same ones can be added again. */
export const SAMPLE_ID_PREFIX = 'sample-';

/**
 * How a sync room measures a record, which is a row, or all the values together. The app uses the
 * same measure to find the one that the room refused. Weights are estimates of the memory a room
 * needs, from measurements: many small cells cost far more than their text, and text is copied when
 * a new device downloads everything.
 */
const CELL_WEIGHT = 200;
const RECORD_WEIGHT = 450;
const TEXT_WEIGHT = 4;
/**
 * How much a room weighs, as `weighRecord` measures it. A room at the limit holds about 900 full
 * recipes (12 ingredients and 8 steps), or 888 with a photo each, and works within 104 of its 128 MB,
 * even if a text has an emoji or the like, which makes the whole download take double. It also stays
 * below the 16 MB that TinyBase's client accepts.
 */
export const MAX_ROOM = 49_500_000;
/** About 120 KB of text. */
export const MAX_RECORD = 500_000;

/** Made on first use: the app loads this file also on devices that never sync. */
let encoder: TextEncoder | undefined;
export function bytesOf(text: string): number {
  encoder ??= new TextEncoder();
  return encoder.encode(text).length;
}

/** Weighs what is stored, which is JSON: there, some characters take six times their size. */
const weighJson = (value: unknown) => TEXT_WEIGHT * bytesOf(JSON.stringify(value));

/** An undefined value is a deleted one. */
export function weighCell(id: string, value: unknown): number {
  return CELL_WEIGHT + weighJson(id) + (value === undefined ? 0 : weighJson(value));
}

/** A record without its cells. The key is the JSON of `[tableId, rowId]`, or of `[]` for the values. */
export function weighKey(key: string): number {
  return RECORD_WEIGHT + weighJson(key);
}

/** The cells are `[time, value]`, or `[time]` for a deleted one. */
export function weighRecord(
  key: string,
  cells: Readonly<Record<string, readonly [time: string, value?: unknown]>>,
): number {
  return Object.entries(cells).reduce(
    (sum, [id, [, value]]) => sum + weighCell(id, value),
    weighKey(key),
  );
}

const GOOGLE_ACCESS = ['none', 'this_device', 'other_device'] as const;
/**
 * Whether a space can be entered with a Google account, and whether this device proved to be of that
 * account, by getting in or linking it. If it didn't, replacing the code takes that way in away. The app
 * needs it to warn a person before they lose their only way in.
 */
export type GoogleAccess = (typeof GOOGLE_ACCESS)[number];

export const readGoogleAccess = (value: unknown): GoogleAccess | undefined =>
  GOOGLE_ACCESS.find((access) => access === value);
