import type { KeyValueStorage } from './device-id';

/** Web: the browser's localStorage. */
export const deviceStorage: KeyValueStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => {
    localStorage.setItem(key, value);
  },
};
