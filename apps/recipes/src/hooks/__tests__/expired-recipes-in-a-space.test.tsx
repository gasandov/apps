import { SYNC_PING } from '@apps/shared';
import { act } from 'react';

import { createTestRoot } from '@/components/sync/__tests__/react-root';
import type { MembershipState } from '@/lib/sync/membership';
import { createFirstSyncMark, createSyncAccess } from '@/lib/sync/sync-access';
import { DELETION_CLOCK_KEY } from '@/store/delete-expired';
import { TinyBaseProvider } from '@/store/hooks';
import { hasRecipe, moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { addRecipe, updateRecipe } from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';
import { type ConnectionOptions, createSyncConnection } from '@/sync/connection';
import { UP_TO_DATE_LIMIT_MS } from '@/sync/link';
import { SyncProvider } from '@/sync/sync-provider';
import {
  createFakeApp,
  createFakeRoom,
  type FakeApp,
  type FakeRoom,
} from '@/sync/__tests__/fake-room';

import { useExpiredRecipes } from '../use-expired-recipes';

/** The hook with the real connection and TinyBase's real client, over sockets that go to a store. */

const mockNow: {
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

const SECOND = 1_000;
const DAY = 24 * 60 * 60 * SECOND;
/** Of the server too. */
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

let room: FakeRoom;
/** The device that looks, and another one of the same space. */
let one: FakeApp;
let two: FakeApp;
let id: string;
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
const isOnDevice = ({ store }: FakeApp) => store.hasRow('recipes', id);
const join = (space: string) => {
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
const leave = () => {
  mockNow.membership = { status: 'none' };
  return draw();
};
/** Opens and closes the app each day. */
async function openEachDay(days: number) {
  for (let day = 0; day < days; day++) {
    await pass(DAY);
    await act(async () => root.unmount());
    root = createTestRoot();
    await draw();
  }
}
/** Nobody has the app in view for this long, and then both connect again. */
async function comeBackAfter(ms: number) {
  await hideBothFor(ms);
  await act(async () => two.show());
  await pass(5 * SECOND);
  await act(async () => one.show());
}
async function hideBothFor(ms: number) {
  await act(async () => [one, two].forEach((app) => app.hide()));
  await pass(ms);
}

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

/** Deleted on both, and this device has started to count. Returns since when. */
async function almostOver() {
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

it('deletes on all when the 60 days are over, not the 30 that the app promises, and it has just heard from the server', async () => {
  await almostOver();
  // Days 31 and 59.
  for (const days of [30, 28]) {
    await comeBackAfter(days * DAY);
    await pass(5 * SECOND);
    expect([one, two].map(isOnDevice)).toEqual([true, true]);
  }
  await comeBackAfter(2 * DAY);
  await pass(10 * SECOND);
  expect([one, two].map(isOnDevice)).toEqual([false, false]);
  expect(one.store.getRowCount('recipes')).toBe(1);
});

describe('a device that recovers it offline on day 29', () => {
  /** It connects again on this day. The first one connects a few times before. */
  async function recoverThenSyncOn(day: number) {
    const start = await almostOver();
    await act(async () => two.hide());
    const passUntil = (then: number) => pass(start + then * DAY - Date.now());
    /** Only the first one connects. */
    const oneConnects = async () => {
      await act(async () => one.hide());
      await pass(120 * SECOND);
      await act(async () => one.show());
      await pass(10 * SECOND);
    };
    await passUntil(29);
    await act(async () => void recoverRecipe(two.store, id));
    for (const then of [31, 45, 61].filter((other) => other < day)) {
      await passUntil(then);
      await oneConnects();
      expect(hasRecipe(one.store, id)).toBe(false);
    }
    await passUntil(day);
    await act(async () => two.show());
    await pass(10 * SECOND);
  }

  it('gets it back on all if it connects on day 50', async () => {
    await recoverThenSyncOn(50);
    expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
    expect(two.lost).toEqual([]);
    // Nor is it deleted when the 60 days would be over.
    await comeBackAfter(20 * DAY);
    await pass(10 * SECOND);
    expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
  });

  it('loses it on day 62, and is told', async () => {
    await recoverThenSyncOn(62);
    expect([one, two].map(isOnDevice)).toEqual([false, false]);
    expect(two.lost).toEqual([{ id, title: 'Mole' }]);
  });
});

it.each(['one, again', 'another'])(
  'does not count in a space the days out of it, on joining %s',
  async (next) => {
    await join('one');
    await pass(5 * SECOND);
    await leave();
    moveToRecentlyDeleted(one.store, id);
    await openEachDay(61);
    expect(isOnDevice(one)).toBe(true);
    await join(next);
    await pass(10 * SECOND);
    // Now the others see it deleted, with all their days to recover it.
    expect([one, two].map(isOnDevice)).toEqual([true, true]);
    expect(hasRecipe(two.store, id)).toBe(false);
    recoverRecipe(two.store, id);
    await pass(10 * SECOND);
    expect(hasRecipe(one.store, id)).toBe(true);
  },
);

it('deletes nothing that others recovered if the connection died in silence', async () => {
  const start = await almostOver();
  await comeBackAfter(58 * DAY);
  // It stays open until just after the end, and then nothing arrives any more.
  await pass(start + 60 * DAY + 60 * SECOND - Date.now());
  const socket = one.socket();
  socket.isDead = true;
  await act(async () => void recoverRecipe(two.store, id));
  await pass(5 * SECOND);
  const other = one.store.getRowIds('recipes').find((rowId) => rowId !== id) ?? '';
  await act(async () => void updateRecipe(one.store, other, pastaInput({ title: 'Flan 2' })));
  await pass(5 * SECOND);
  // It still thinks that it is connected, and that the recipe is deleted.
  expect(one.socket()).toBe(socket);
  expect(socket.closedWith).toBeUndefined();
  expect(hasRecipe(one.store, id)).toBe(false);
  expect(isOnDevice(one)).toBe(true);
  await pass(180 * SECOND);
  expect(one.socket()).not.toBe(socket);
  expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
});

describe('with a save that takes long just before deleting', () => {
  /** Lets the save end, once something else has happened. */
  let finish: (saved: boolean) => void;
  beforeEach(async () => {
    await almostOver();
    mockNow.save = () => new Promise((resolve) => (finish = resolve));
    await comeBackAfter(61 * DAY);
    await pass(5 * SECOND);
  });
  const end = async () => {
    mockNow.save = async () => true;
    await act(async () => finish(true));
    return isOnDevice(one);
  };

  it('deletes if nothing changed meanwhile', async () => {
    expect(await end()).toBe(false);
  });

  it.each([
    ['the device slept, and a clock stopped', () => jest.setSystemTime(Date.now() + DAY)],
    ['it took too long', () => pass(UP_TO_DATE_LIMIT_MS)],
    [
      'it took too long, and someone set the clock',
      async () => {
        await pass(UP_TO_DATE_LIMIT_MS + SECOND);
        jest.setSystemTime(Date.now() - UP_TO_DATE_LIMIT_MS);
      },
    ],
    ['the connection ended', () => act(async () => one.socket().drop(1006))],
    ['the device left the space', leave],
  ])('keeps it if %s', async (_what, happen) => {
    await happen();
    expect(await end()).toBe(true);
  });

  it('keeps it if a recovery has arrived, and is not in the store yet', async () => {
    const { received } = one.socket();
    const before = received.length;
    await act(async () => void recoverRecipe(two.store, id));
    while (!received.slice(before).some((text) => text.includes(id))) {
      await pass(10); // Jest ends it if it never comes.
    }
    await pass(200); // It is in the relay, and the next exchange waits for a second.
    expect(hasRecipe(one.store, id)).toBe(false);
    expect(await end()).toBe(true);
    await pass(10 * SECOND);
    expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
  });
});

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'deletes nothing that others recovered before it sent message %i, if it looked after that',
  async (count) => {
    await almostOver();
    await hideBothFor(61 * DAY);
    // Nobody knows yet: that one is hidden, so it doesn't connect.
    await act(async () => void recoverRecipe(two.store, id));
    const sent = () => one.socket().sent.filter((text) => text !== SYNC_PING.request).length;
    /** How many messages it had sent when it looked. It doesn't look if nothing is deleted. */
    let sentAtLook: number | undefined;
    mockNow.save = async () => {
      sentAtLook ??= sent();
      return true;
    };
    const connections = room.sockets.length;
    await act(async () => one.show());
    for (let step = 0, isRecovered = false; step < 1_000; step++) {
      if (!isRecovered && room.sockets.length > connections && sent() >= count) {
        isRecovered = true;
        room.store.applyMergeableChanges(two.store.getMergeableContent());
      }
      await pass(5);
    }
    const lookedBefore = sentAtLook !== undefined && sentAtLook < count;
    expect(lookedBefore || hasRecipe(one.store, id)).toBe(true);
  },
);
