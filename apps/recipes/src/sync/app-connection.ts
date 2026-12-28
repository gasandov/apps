import { type ConnectionOptions, createSyncConnection, type SyncConnection } from './connection';
import { appSurroundings } from './surroundings';

export type AppConnectionOptions = Omit<ConnectionOptions, 'surroundings'>;

/**
 * The connection on a real device. Only `load-sync-code.ts` uses this file,
 * when sync is turned on: importing it elsewhere would make everyone load it.
 */
export function createAppConnection(options: AppConnectionOptions): SyncConnection {
  return createSyncConnection({ ...options, surroundings: appSurroundings });
}
