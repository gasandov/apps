import { act, type ReactNode, StrictMode } from 'react';
import { AppState } from 'react-native';

import { createTestRoot } from '@/components/sync/__tests__/react-root';
import type { AppStore } from '@/store/create-store';
import { StoreProvider, useAppStore, useDeviceStorage } from '@/store/store-provider';

import type { SyncAccess } from '../access';
import type { AppConnectionOptions } from '../app-connection';
import type { SyncState } from '../connection';
import { loadSyncCode } from '../load-sync-code';
import { SyncProvider, useSync } from '../sync-provider';
import { createSyncSwitch, LOAD_AGAIN_MS, LOAD_LIMIT_MS } from '../sync-switch';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));
jest.mock('@/lib/photo-storage', () => ({ removePhoto: jest.fn() }));
jest.mock('@/lib/chef/device-storage', () => ({
  deviceStorage: { getItem: jest.fn(() => null), setItem: jest.fn() },
}));
let finishLoading: () => void;
jest.mock('@/store/persister', () => ({
  createStorageBackend: () => ({
    load: () => new Promise<void>((resolve) => (finishLoading = resolve)),
    save: async () => undefined,
    close: () => undefined,
  }),
}));
jest.mock('../load-sync-code', () => ({ loadSyncCode: jest.fn() }));

const { deviceStorage } = jest.requireMock<{
  deviceStorage: Record<'getItem' | 'setItem', jest.Mock>;
}>('@/lib/chef/device-storage');
const connect = jest.fn(createFakeConnection);

const SYNCED: SyncState = {
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
};

/** Connections that only say what they are told to. */
let opened: {
  options: AppConnectionOptions;
  stop: jest.Mock;
  retry: jest.Mock;
  tell: (state: SyncState) => void;
}[];
function createFakeConnection(options: AppConnectionOptions) {
  let state: SyncState = { status: 'connecting' };
  let watcher: () => void = () => undefined;
  const connection = {
    options,
    stop: jest.fn(),
    retry: jest.fn(),
    getState: () => state,
    watch(onChange: () => void) {
      watcher = onChange;
      return () => undefined;
    },
    tell(next: SyncState) {
      state = next;
      watcher();
    },
  };
  opened.push(connection);
  return connection;
}

const createAccess = () => ({
  spaceId: 'space',
  getTicket: jest.fn<ReturnType<SyncAccess['getTicket']>, []>(() => new Promise(() => undefined)),
  firstSyncDone: jest.fn(() => true),
  markFirstSyncDone: jest.fn(),
});

/** What the screens inside see, each time. */
type Seen = ReturnType<typeof useSync> &
  Readonly<{ store: AppStore; storage: ReturnType<typeof useDeviceStorage> }>;
let seen: Seen[];
const note = (now: Seen) => void seen.push(now);
const lastState = () => seen.at(-1)?.state;
function Screen() {
  note({ ...useSync(), store: useAppStore(), storage: useDeviceStorage() });
  return null;
}

let root: ReturnType<typeof createTestRoot>;
const show = (node: ReactNode) =>
  act(async () => root.render(<StoreProvider>{node}</StoreProvider>));
const load = () => act(async () => finishLoading());

beforeEach(() => {
  // In development, mock recipes are loaded with `import()`, which Jest can't run.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __DEV__: false });
  opened = [];
  seen = [];
  connect.mockClear();
  jest.mocked(loadSyncCode).mockReset().mockResolvedValue(connect);
  deviceStorage.getItem.mockClear();
  deviceStorage.setItem.mockClear();
  root = createTestRoot();
});

afterEach(async () => {
  await act(async () => root.unmount());
  jest.restoreAllMocks();
});

it('does nothing at all without access', async () => {
  const fetchSpy = jest.spyOn(globalThis, 'fetch');
  const socketSpy = jest.spyOn(globalThis, 'WebSocket');
  const watchApp = jest.spyOn(AppState, 'addEventListener');
  await show(
    <SyncProvider>
      <Screen />
    </SyncProvider>,
  );
  await load();
  await act(async () => seen.at(-1)?.retry());
  expect(seen.length).toBeGreaterThan(0);
  expect(new Set(seen.map(({ state }) => state.status))).toEqual(new Set(['off']));
  expect(loadSyncCode).not.toHaveBeenCalled();
  expect(connect).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(socketSpy).not.toHaveBeenCalled();
  expect(deviceStorage.getItem).not.toHaveBeenCalled(); // Where attempts are counted.
  expect(deviceStorage.setItem).not.toHaveBeenCalled();
  expect(watchApp).not.toHaveBeenCalled();
});

it('connects once the data has loaded, tells how it goes, and stops without access', async () => {
  const access = createAccess();
  const onRecipesLost = jest.fn();
  const withAccess = (value: SyncAccess | undefined, listener = onRecipesLost) => (
    <SyncProvider access={value} onRecipesLost={listener}>
      <Screen />
    </SyncProvider>
  );
  await show(withAccess(access));
  expect(connect).not.toHaveBeenCalled();
  await load();
  expect(opened).toHaveLength(1);
  const [first] = opened;
  expect(first?.options).toMatchObject({ store: seen.at(-1)?.store, access });
  expect(first?.options.storage).toBe(seen.at(-1)?.storage);
  expect(lastState()).toEqual({ status: 'connecting' });
  await act(async () => first?.tell(SYNCED));
  expect(lastState()).toBe(SYNCED);
  seen.at(-1)?.retry();
  expect(first?.retry).toHaveBeenCalledTimes(1);

  // Another listener is not another connection.
  const latest = jest.fn();
  await show(withAccess(access, latest));
  const lost = [{ id: 'one', title: 'Sopa' }];
  first?.options.onRecipesLost(lost);
  expect(latest.mock.calls).toEqual([[lost]]);
  expect(onRecipesLost).not.toHaveBeenCalled();
  expect(opened).toHaveLength(1);

  const other = createAccess();
  await show(withAccess(other));
  expect(first?.stop).toHaveBeenCalledTimes(1);
  expect(opened.map(({ options }) => options.access)).toEqual([access, other]);
  await show(withAccess(undefined));
  expect(opened[1]?.stop).toHaveBeenCalledTimes(1);
  expect(lastState()).toEqual({ status: 'off' });
});

it('makes one connection in strict mode, and stops it when the app goes', async () => {
  const access = createAccess();
  await act(async () =>
    root.render(
      <StrictMode>
        <StoreProvider>
          <SyncProvider access={access} onRecipesLost={jest.fn()}>
            <Screen />
          </SyncProvider>
        </StoreProvider>
      </StrictMode>,
    ),
  );
  await load();
  expect(opened).toHaveLength(1);
  expect(opened[0]?.stop).not.toHaveBeenCalled();
  await act(async () => root.unmount());
  expect(opened[0]?.stop).toHaveBeenCalledTimes(1);
});

describe('loading the sync code', () => {
  const settle = () => jest.advanceTimersByTimeAsync(0);
  const options = { access: createAccess() } as unknown as AppConnectionOptions; // Only passed on.

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.useRealTimers());

  it('connects nothing if it is turned off meanwhile', async () => {
    const sync = createSyncSwitch(async () => connect);
    sync.turnOn(options)();
    await settle();
    expect(connect).not.toHaveBeenCalled();
    expect(sync.getState()).toEqual({ status: 'off' });
  });

  it('tries again when it fails, by itself or when asked', async () => {
    const loadCode = jest.fn(async () => connect).mockRejectedValueOnce(new Error('No network'));
    loadCode.mockRejectedValueOnce(new Error('No network'));
    const sync = createSyncSwitch(loadCode);
    const turnOff = sync.turnOn(options);
    await settle();
    expect(sync.getState()).toEqual({
      status: 'waiting',
      reason: 'notLoaded',
      retryAt: Date.now() + LOAD_AGAIN_MS,
    });
    sync.retry();
    sync.retry();
    await settle();
    expect(loadCode).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(LOAD_AGAIN_MS);
    expect(loadCode).toHaveBeenCalledTimes(3);
    expect(opened).toHaveLength(1);
    turnOff();
    await jest.advanceTimersByTimeAsync(LOAD_AGAIN_MS * 2);
    expect(loadCode).toHaveBeenCalledTimes(3);
  });

  it('says that there is no network if that is why', async () => {
    jest.replaceProperty(globalThis, 'navigator', { ...navigator, onLine: false });
    const sync = createSyncSwitch(jest.fn().mockRejectedValue(new Error('No network')));
    const turnOff = sync.turnOn(options);
    await settle();
    expect(sync.getState()).toMatchObject({ status: 'waiting', reason: 'noConnection' });
    turnOff();
  });

  it('gives up on a file that never comes, and makes one connection if it comes late', async () => {
    // As the browser does, each try waits for the same file.
    let arrive: (code: typeof connect) => void = () => undefined;
    const file = new Promise<typeof connect>((resolve) => (arrive = resolve));
    const loadCode = jest.fn(() => file);
    const sync = createSyncSwitch(loadCode);
    const turnOff = sync.turnOn(options);
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT_MS - 1);
    expect(sync.getState()).toEqual({ status: 'connecting' });
    sync.retry(); // It is still trying.
    expect(loadCode).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(sync.getState()).toMatchObject({ status: 'waiting', reason: 'notLoaded' });
    sync.retry();
    expect(sync.getState()).toEqual({ status: 'connecting' });
    arrive(connect);
    await settle();
    await jest.advanceTimersByTimeAsync(LOAD_AGAIN_MS * 3);
    expect(loadCode).toHaveBeenCalledTimes(2);
    expect(opened).toHaveLength(1);
    turnOff();
  });

  it('does not connect by itself with a file that comes while it waits', async () => {
    let arrive: (code: typeof connect) => void = () => undefined;
    const file = new Promise<typeof connect>((resolve) => (arrive = resolve));
    const sync = createSyncSwitch(() => file);
    const turnOff = sync.turnOn(options);
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT_MS);
    arrive(connect);
    await settle();
    expect(opened).toHaveLength(0);
    await jest.advanceTimersByTimeAsync(LOAD_AGAIN_MS);
    expect(opened).toHaveLength(1);
    turnOff();
  });

  it('stops if the connection itself can not start, and tries again only when asked', async () => {
    const fail = jest.fn((): never => {
      throw new Error('Our mistake');
    });
    const start = jest.fn<ReturnType<typeof createFakeConnection>, [AppConnectionOptions]>(fail);
    const sync = createSyncSwitch(async () => start);
    const turnOff = sync.turnOn(options);
    await settle();
    expect(sync.getState()).toEqual({ status: 'stopped', reason: 'invalid' });
    await jest.advanceTimersByTimeAsync(LOAD_AGAIN_MS * 2);
    expect(fail).toHaveBeenCalledTimes(1);
    start.mockImplementation(createFakeConnection);
    sync.retry();
    sync.retry();
    await settle();
    expect(opened).toHaveLength(1);
    expect(sync.getState()).toEqual({ status: 'connecting' });
    turnOff();
    expect(sync.getState()).toEqual({ status: 'off' });
  });
});
