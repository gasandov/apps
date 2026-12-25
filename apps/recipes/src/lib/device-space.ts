import type { SpaceUse } from './space-use';

/** Phones: undefined, as the app has no limit of its own there, only the free space of the phone. */
export function getSpaceUse(): Promise<SpaceUse | undefined> {
  return Promise.resolve(undefined);
}

/** Phones: nothing to ask, as the system keeps the data until the app is uninstalled. */
export function askToKeepData(): Promise<void> {
  return Promise.resolve();
}
