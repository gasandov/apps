import { act } from 'react';
import { AppState } from 'react-native';

import type { MembershipState } from '@/lib/sync/membership';
import { createFirstSyncMark, createSyncAccess } from '@/lib/sync/sync-access';
import { deleteExpired, deleteExpiredPhotos } from '@/store/delete-expired';
import { renderHook } from '@/test-utils/render-hook';

import { useExpiredRecipes } from '../use-expired-recipes';

type OnUpToDate = (isStillUpToDate: () => boolean) => void;
const mockNow: { membership: MembershipState; tellUpToDate: OnUpToDate; deleted: object[] } = {
  membership: { status: 'none' },
  tellUpToDate: () => undefined,
  deleted: [],
};
jest.mock('@/store/delete-expired', () => ({
  LOOK_EVERY_MS: 3_600_000,
  deleteExpired: jest.fn(async () => []),
  deleteExpiredPhotos: jest.fn(async () => []),
}));
jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));
jest.mock('@/store/store-provider', () => ({
  useAppStore: () => 'store',
  useDeviceStorage: () => 'storage',
}));
jest.mock('@/store/hooks', () => ({ useDeletedRecipes: () => mockNow.deleted }));
jest.mock('../use-membership', () => ({ useMembership: () => mockNow.membership }));
jest.mock('../use-recipe-chat', () => ({ forgetRecipeChat: jest.fn() }));
jest.mock('@/sync/sync-provider', () => ({
  useUpToDate: (onUpToDate: OnUpToDate) => (mockNow.tellUpToDate = onUpToDate),
}));

const look = jest.mocked(deleteExpired);
const readClock = () => look.mock.lastCall?.[0].readClock();
let monotonic = 0;
const membership = {
  status: 'member',
  id: 'one',
  access: createSyncAccess(
    'one',
    async () => ({ ticket: 't', serverTime: 5_000 }),
    createFirstSyncMark({ getItem: () => null, setItem: () => undefined }),
    () => monotonic,
  ),
  code: 'A',
  codeMayBeOld: false,
  codeIsOld: false,
} as const satisfies MembershipState;

let tellActive: (state: 'active') => void;
beforeEach(() => {
  jest.useFakeTimers({ now: 1_000 });
  look.mockClear();
  jest.mocked(deleteExpiredPhotos).mockClear();
  tellActive = () => undefined;
  Object.assign(mockNow, { membership: { status: 'none' }, deleted: [] });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    tellActive = listener;
    return { remove: () => undefined };
  });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('looks at its own clock alone: on opening, each hour, on coming back and after a deletion', async () => {
  const hook = await renderHook(useExpiredRecipes);
  expect(look).toHaveBeenCalledTimes(1);
  expect(readClock()).toEqual({ now: 1_000 });
  await act(async () => jest.advanceTimersByTime(3_600_000));
  expect(look).toHaveBeenCalledTimes(2);
  await act(async () => tellActive('active'));
  expect(look).toHaveBeenCalledTimes(3);
  mockNow.deleted = [{ id: 'a', deletedAt: 5 }];
  await hook.rerender(useExpiredRecipes);
  expect(look).toHaveBeenCalledTimes(4);
  await hook.unmount();
  expect(readClock()).toBeUndefined();
});

it('in a space only looks when told that all is here, by the clock of the server', async () => {
  mockNow.membership = membership;
  const hook = await renderHook(useExpiredRecipes);
  await act(async () => jest.advanceTimersByTime(7_200_000));
  await act(async () => tellActive('active'));
  expect(look).not.toHaveBeenCalled();

  let isStillUpToDate = true;
  mockNow.tellUpToDate(() => isStillUpToDate);
  expect(look).toHaveBeenCalledTimes(1);
  expect(readClock()).toBeUndefined(); // No ticket yet, so no time.
  await membership.access.getTicket(new AbortController().signal);
  monotonic += 70;
  jest.setSystemTime(Date.UTC(2090, 0)); // Its own clock doesn't count.
  expect(readClock()).toEqual({ now: 5_070, space: 'one' });
  isStillUpToDate = false;
  expect(readClock()).toBeUndefined();
  await hook.unmount();
  // The replaced photos too, which out of a space nobody else would hear of.
  expect(deleteExpiredPhotos).toHaveBeenCalledTimes(look.mock.calls.length);
});
