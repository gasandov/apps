import { act } from 'react';

import { createTestRoot } from '@/components/sync/__tests__/react-root';
import type { MembershipState } from '@/lib/sync/membership';
import { createFirstSyncMark, createSyncAccess } from '@/lib/sync/sync-access';
import { DELETION_CLOCK_KEY } from '@/store/delete-expired';
import { TinyBaseProvider } from '@/store/hooks';
import { hasRecipe, moveToRecentlyDeleted } from '@/store/recently-deleted';
import { addRecipe } from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';
import { type ConnectionOptions, createSyncConnection } from '@/sync/connection';
import { SyncProvider } from '@/sync/sync-provider';
import {
  createFakeApp,
  createFakeRoom,
  type FakeApp,
  type FakeRoom,
} from '@/sync/__tests__/fake-room';

import { useExpiredRecipes } from '../use-expired-recipes';

/**
 * For the tests of the hook with the real connection and TinyBase's real client, over sockets that
 * go to a store. They import this file before the app's, as it replaces some of them.
 */

export const mockNow: {
  app?: FakeApp;
  membership: MembershipState;
  texts: Map<string, string>;
  save: () => Promise<boolean>;
} = { membership: { status: 'none' }, texts: new Map(), save: async () => true };

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/lib/chef/device-storage', () => ({
  deviceStorage: {
    getItem: (key: string) => mockNow.texts.get(key) ?? null,
    setItem: (key: string, text: string) => void mockNow.texts.set(key, text),
  },
}));
const mockStorage = {
  merge: (...args: Parameters<ConnectionOptions['storage']['merge']>) =>
    mockNow.app?.options.storage.merge(...args),
  save: () => mockNow.save(),
};
jest.mock('@/store/store-provider', () => ({
  useAppStore: () => mockNow.app?.store,
  useDeviceStorage: () => mockStorage,
}));
jest.mock('../use-membership', () => ({ useMembership: () => mockNow.membership }));
jest.mock('../use-recipe-chat', () => ({ forgetRecipeChat: jest.fn() }));
jest.mock('@/sync/load-sync-code', () => ({
  loadSyncCode: async () => (options: ConnectionOptions) =>
    mockConnect({ ...options, surroundings: mockSurroundings() }),
}));
const mockConnect = createSyncConnection;
const mockSurroundings = () => {
  if (mockNow.app === undefined) {
    throw new Error('No app yet');
  }
  return mockNow.app.options.surroundings;
};

export const SECOND = 1_000;
export const DAY = 24 * 60 * 60 * SECOND;
/** Of the server too. */
export const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

export let room: FakeRoom;
/** The device that looks, and another one of the same space. */
export let one: FakeApp;
export let two: FakeApp;
export let id: string;
let root: ReturnType<typeof createTestRoot>;

function Expired() {
  useExpiredRecipes();
  return null;
}
async function draw() {
  const { membership } = mockNow;
  await act(async () =>
    root.render(
      <TinyBaseProvider store={one.store}>
        <SyncProvider
          access={membership.status === 'member' ? membership.access : undefined}
          onRecipesLost={() => undefined}
        >
          <Expired />
        </SyncProvider>
      </TinyBaseProvider>,
    ),
  );
}
export const isOnDevice = ({ store }: FakeApp) => store.hasRow('recipes', id);
export const join = (space: string) => {
  const access = createSyncAccess(
    space,
    one.options.access.getTicket,
    createFirstSyncMark({ getItem: () => null, setItem: () => undefined }),
  );
  mockNow.membership = {
    status: 'member',
    id: space,
    code: 'A',
    codeMayBeOld: false,
    codeIsOld: false,
    access,
  };
  return draw();
};
export const leave = () => {
  mockNow.membership = { status: 'none' };
  return draw();
};
/** Opens and closes the app each day. */
export async function openEachDay(days: number) {
  for (let day = 0; day < days; day++) {
    await pass(DAY);
    await act(async () => root.unmount());
    root = createTestRoot();
    await draw();
  }
}
/** Nobody has the app in view for this long, and then both connect again. */
export async function comeBackAfter(ms: number) {
  await hideBothFor(ms);
  await act(async () => two.show());
  await pass(5 * SECOND);
  await act(async () => one.show());
}
export async function hideBothFor(ms: number) {
  await act(async () => [one, two].forEach((app) => app.hide()));
  await pass(ms);
}

/** Two devices of a space with the recipe, for each test of the file that calls it. */
export function setUpTwoDevices() {
  beforeEach(async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    jest.useFakeTimers({ now: Date.UTC(2026, 11, 25, 10) });
    room = createFakeRoom();
    one = createFakeApp(room, {
      fill: (store) => {
        id = addRecipe(store, pastaInput({ title: 'Mole' }));
        addRecipe(store, pastaInput({ title: 'Flan' }));
      },
    });
    await pass(5 * SECOND);
    one.connection.stop();
    two = createFakeApp(room);
    await pass(5 * SECOND);
    expect(hasRecipe(two.store, id)).toBe(true);
    Object.assign(mockNow, {
      app: one,
      membership: { status: 'none' },
      texts: new Map(),
      save: async () => true,
    });
    root = createTestRoot();
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    two.connection.stop();
    await pass(60 * SECOND);
    jest.useRealTimers();
  });
}

/** Deleted on both, and this device has started to count. Returns since when. */
export async function almostOver() {
  await join('one');
  moveToRecentlyDeleted(one.store, id);
  await pass(5 * SECOND);
  const start = Date.now();
  await comeBackAfter(DAY);
  await pass(5 * SECOND);
  expect(mockNow.texts.get(DELETION_CLOCK_KEY)).toContain(id);
  expect(isOnDevice(two)).toBe(true);
  return start;
}
