/** The few storage calls the device ID needs; each platform provides them. */
export type KeyValueStorage = Readonly<{
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}>;

export const DEVICE_ID_KEY = 'recipes.deviceId';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The random ID that stands for this device in API calls (guest daily limit).
 * Made on first use and kept; a damaged value is replaced. It is not an account.
 * Throws if it can't be read or kept. Sync has one of its own, under another key.
 */
export function getDeviceId(
  storage: KeyValueStorage,
  makeId: () => string,
  key = DEVICE_ID_KEY,
): string {
  const saved = storage.getItem(key);
  if (saved !== null && UUID.test(saved)) return saved;
  const created = makeId();
  storage.setItem(key, created);
  return created;
}
