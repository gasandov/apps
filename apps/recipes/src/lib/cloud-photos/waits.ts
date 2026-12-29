/** How long the photos of the cloud wait. */
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** So that not all devices ask again in the first second of the day. */
export const DAY_SPREAD_MS = 15 * MINUTE;

/** Until the limits of the day (UTC) start again, by the server's clock. `random` is from 0 to 1. */
export const untilNextDay = (serverNow: number, random: number): number =>
  DAY - (serverNow % DAY) + random * DAY_SPREAD_MS;
