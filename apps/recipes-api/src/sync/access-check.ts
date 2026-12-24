import type { RoomStorage } from 'cloudflare:workers';

/**
 * How often a room with open connections looks up whether their devices still have access, in case
 * a revocation never reached it. Each check wakes the room: one row written and about 130 read.
 */
export const ACCESS_CHECK_MS = 30 * 60_000;

type Alarms = Pick<RoomStorage, 'getAlarm' | 'setAlarm'>;

/** Plans a check unless one is already planned, so connecting again and again costs nothing. */
export async function planAccessCheck(alarms: Alarms): Promise<void> {
  if ((await alarms.getAlarm()) === null) await alarms.setAlarm(Date.now() + ACCESS_CHECK_MS);
}

/** Runs a planned check, and plans the next one only while there are open connections. */
export async function runAccessCheck(
  alarms: Alarms,
  hasConnections: () => boolean,
  check: () => Promise<void>,
): Promise<void> {
  if (!hasConnections()) return;
  try {
    await check();
  } catch (error) {
    console.error('Could not check access, trying again next time', error);
  }
  if (hasConnections()) await alarms.setAlarm(Date.now() + ACCESS_CHECK_MS);
}
