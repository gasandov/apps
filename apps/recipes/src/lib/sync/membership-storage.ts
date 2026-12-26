import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  deleteItemAsync,
  getItem,
  setItem,
} from 'expo-secure-store';
import { AppState } from 'react-native';

import type { MembershipStorage } from './membership';

/**
 * Phones: the system's secure storage. On iOS it survives uninstalling the app, and this option
 * keeps it out of the backups restored on another phone, which must join as a device of its own.
 * On Android it is a file that only this installation can decrypt: anywhere else it reads as null.
 */
export const membershipStorage: MembershipStorage = {
  getItem: (key) => getItem(key),
  setItem: (key, value) =>
    setItem(key, value, { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  removeItem: (key) => deleteItemAsync(key),
  // Nothing else changes it, but a read may fail, such as while the phone is locked.
  watch(_key, onChange) {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        onChange();
      }
    });
    return () => subscription.remove();
  },
};
