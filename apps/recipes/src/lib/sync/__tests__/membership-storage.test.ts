import * as SecureStore from 'expo-secure-store';

import { MEMBERSHIP_KEY } from '../membership';
import { membershipStorage } from '../membership-storage';

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItem: jest.fn(() => 'kept'),
  setItem: jest.fn(),
  deleteItemAsync: jest.fn(async () => undefined),
}));

it('uses secure storage on phones, and stays out of backups for other phones', async () => {
  expect(membershipStorage.read()).toBe('kept');
  membershipStorage.write('text');
  expect(SecureStore.setItem).toHaveBeenCalledWith(MEMBERSHIP_KEY, 'text', {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  await membershipStorage.remove();
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(MEMBERSHIP_KEY);
});
