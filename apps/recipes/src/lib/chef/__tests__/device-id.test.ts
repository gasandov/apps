import { DEVICE_ID_KEY, getDeviceId, type KeyValueStorage } from '../device-id';

function memoryStorage(initial?: string): KeyValueStorage & { saved: Map<string, string> } {
  const saved = new Map<string, string>();
  if (initial !== undefined) saved.set(DEVICE_ID_KEY, initial);
  return {
    saved,
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => {
      saved.set(key, value);
    },
  };
}

const ID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

describe('getDeviceId', () => {
  it('creates and saves an ID on first use', () => {
    const storage = memoryStorage();
    expect(getDeviceId(storage, () => ID)).toBe(ID);
    expect(storage.saved.get(DEVICE_ID_KEY)).toBe(ID);
  });

  it('keeps the saved ID', () => {
    const storage = memoryStorage(ID);
    expect(getDeviceId(storage, () => 'other')).toBe(ID);
  });

  it('replaces a damaged value', () => {
    const storage = memoryStorage('not-a-uuid');
    expect(getDeviceId(storage, () => ID)).toBe(ID);
    expect(storage.saved.get(DEVICE_ID_KEY)).toBe(ID);
  });
});
