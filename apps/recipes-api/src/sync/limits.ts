import type { SyncStore } from './store';

export type SyncAction = 'create' | 'join';

const HOUR_MS = 60 * 60 * 1000;

/** Hits allowed per hour, for one device and for one IP. Joining allows more: a code is hard to guess anyway. */
const LIMITS: Readonly<Record<SyncAction, { device: number; ip: number }>> = {
  create: { device: 5, ip: 10 },
  join: { device: 10, ip: 30 },
};

/** Start of the hour that `now` falls in. */
export function windowStart(now: number): number {
  return Math.floor(now / HOUR_MS) * HOUR_MS;
}

/** The rate-limit keys of one request. Without an IP only the device key is used. */
export function limitKeys(
  action: SyncAction,
  deviceId: string,
  ip: string | undefined,
): { key: string; max: number }[] {
  const { device, ip: ipMax } = LIMITS[action];
  const keys = [{ key: `${action}:device:${deviceId}`, max: device }];
  if (ip) keys.push({ key: `${action}:ip:${ip}`, max: ipMax });
  return keys;
}

/** Counts this request against every key. True when all of them are still within their limit. */
export async function withinLimits(
  store: SyncStore,
  action: SyncAction,
  deviceId: string,
  ip: string | undefined,
  now: number,
): Promise<boolean> {
  let ok = true;
  for (const { key, max } of limitKeys(action, deviceId, ip)) {
    // Every key is counted, even after one is over, so retries keep being limited.
    if ((await store.countHit(key, windowStart(now))) > max) ok = false;
  }
  return ok;
}
