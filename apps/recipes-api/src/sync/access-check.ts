import type { RoomStorage } from 'cloudflare:workers';

/**
 * How often a room with open connections looks up whether their devices still have access, in case
 * a revocation never reached it. Each check wakes the room: one row written and about 20 read.
 */
export const ACCESS_CHECK_MS = 30 * 60_000;

/**
 * The runtime runs a failed alarm again after 2, 4, 8, 16, 32 and 64 seconds, then gives up. The
 * check gives up one earlier, while it can still act: up to about 100 seconds after the first try, as
 * each one may also wait for the database.
 */
export const MAX_RETRIES = 5;

type Alarms = Pick<RoomStorage, 'getAlarm' | 'setAlarm'>;

interface Connections {
  any(): boolean;
  closeRevoked(): Promise<void>;
  closeAll(): void;
}

/** Plans a check unless one is already planned, so connecting again and again costs nothing. */
export async function planAccessCheck(alarms: Alarms): Promise<void> {
  if ((await alarms.getAlarm()) === null) await alarms.setAlarm(Date.now() + ACCESS_CHECK_MS);
}

/**
 * Runs a planned check, and plans the next one only while there are open connections. If either
 * keeps failing, nobody can tell who still has access, so it closes them all: devices that do
 * connect again.
 */
export async function runAccessCheck(
  alarms: Alarms,
  connections: Connections,
  retryCount: number,
): Promise<void> {
  if (!connections.any()) return;
  try {
    await connections.closeRevoked();
    if (connections.any()) await alarms.setAlarm(Date.now() + ACCESS_CHECK_MS);
  } catch (error) {
    if (retryCount < MAX_RETRIES) throw error;
    console.error('Could not check access, closing all connections', error);
    connections.closeAll();
  }
}
