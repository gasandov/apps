import { readSpaceUse, type SpaceUse } from './space-use';

/** Missing in old browsers and on pages without HTTPS, whatever the types say. */
function storageManager(): Partial<StorageManager> | undefined {
  return navigator.storage;
}

/** Web: the space all the app's data uses, photos included, or undefined if the browser can't say. */
export async function getSpaceUse(): Promise<SpaceUse | undefined> {
  try {
    const estimate = await storageManager()?.estimate?.();
    return estimate && readSpaceUse(estimate);
  } catch {
    return undefined;
  }
}

/**
 * Web: asks the browser not to delete the app's data when the disk fills up.
 * Firefox asks the person, so call this only after they tap something that
 * explains it. Chrome and Safari decide alone. Any of them may say no, so the
 * app never says that the data is safe.
 */
export async function askToKeepData(): Promise<void> {
  try {
    await storageManager()?.persist?.();
  } catch {
    // Nothing changes: the browser keeps the data as it did before.
  }
}
