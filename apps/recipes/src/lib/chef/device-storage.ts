import Storage from 'expo-sqlite/kv-store';

import type { KeyValueStorage } from './device-id';

/** Native: expo-sqlite's key-value store, which survives app restarts. */
export const deviceStorage: KeyValueStorage = {
  getItem: (key) => Storage.getItemSync(key),
  setItem: (key, value) => {
    Storage.setItemSync(key, value);
  },
};
