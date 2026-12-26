import {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  deleteItemAsync,
  getItem,
  setItem,
} from 'expo-secure-store';

import { MEMBERSHIP_KEY, type MembershipStorage } from './membership';

/**
 * Phones: the system's secure storage. On iOS it survives uninstalling the app, and this option
 * keeps it out of the backups restored on another phone, which must join as a device of its own.
 * On Android it is a file that only this installation can decrypt: anywhere else it reads as null.
 */
export const membershipStorage: MembershipStorage = {
  read: () => getItem(MEMBERSHIP_KEY),
  write: (text) =>
    setItem(MEMBERSHIP_KEY, text, { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }),
  remove: () => deleteItemAsync(MEMBERSHIP_KEY),
};
