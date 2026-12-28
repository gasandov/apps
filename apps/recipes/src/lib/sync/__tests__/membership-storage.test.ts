import * as SecureStore from 'expo-secure-store';
import { AppState, type AppStateStatus } from 'react-native';

import { MEMBERSHIP_KEY } from '../membership';
import { membershipStorage } from '../membership-storage';

jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  getItem: jest.fn(() => 'kept'),
  setItem: jest.fn(),
  deleteItemAsync: jest.fn(async () => undefined),
}));

it('uses secure storage on phones, and stays out of backups for other phones', async () => {
  expect(membershipStorage.getItem(MEMBERSHIP_KEY)).toBe('kept');
  membershipStorage.setItem(MEMBERSHIP_KEY, 'text');
  expect(SecureStore.setItem).toHaveBeenCalledWith(MEMBERSHIP_KEY, 'text', {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  await membershipStorage.removeItem(MEMBERSHIP_KEY);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(MEMBERSHIP_KEY);
});

it('says to read again when the app comes back', () => {
  let tell: ((state: AppStateStatus) => void) | undefined;
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    tell = listener;
    return { remove };
  });
  const onChange = jest.fn();
  const stop = membershipStorage.watch(MEMBERSHIP_KEY, onChange);
  tell?.('background');
  expect(onChange).not.toHaveBeenCalled();
  tell?.('active');
  expect(onChange).toHaveBeenCalledTimes(1);
  stop();
  expect(remove).toHaveBeenCalled();
});
