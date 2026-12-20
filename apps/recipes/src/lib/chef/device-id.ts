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
 */
export function getDeviceId(storage: KeyValueStorage, makeId: () => string): string {
  const saved = storage.getItem(DEVICE_ID_KEY);
  if (saved !== null && UUID.test(saved)) return saved;
  const created = makeId();
  storage.setItem(DEVICE_ID_KEY, created);
  return created;
}
