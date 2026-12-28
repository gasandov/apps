import { withTimeLimit } from '@/lib/time-limit';

import type { AppConnectionOptions } from './app-connection';
import type { SyncConnection, SyncState } from './connection';
import { loadSyncCode } from './load-sync-code';
import { isOnline } from './online';
import { setRealTimer } from './waits';

/** How long until it tries again to load the sync code, which on web is a file of its own. */
export const LOAD_AGAIN_MS = 30_000;
/** How long it may take to load. After this it counts as a failure, but the browser goes on. */
export const LOAD_LIMIT_MS = 30_000;

/** The connection's state, or why there isn't one yet. */
export type AppSyncState =
  | SyncState
  | Readonly<{
      status: 'waiting';
      /**
       * The sync code didn't load although there seems to be a network. On web, a tab open since
       * before a deploy asks for a file that is gone, and only reloading the page fixes it.
       */
      reason: 'notLoaded';
      retryAt: number;
    }>;

type OnUpToDate = NonNullable<AppConnectionOptions['onUpToDate']>;

export type SyncSwitch = Pick<SyncConnection, 'watch' | 'retry'> &
  Readonly<{
    /** The same object until something changes. */
    getState: () => AppSyncState;
    /** Calls back on each `onUpToDate` of a connection. Returns a way to stop. */
    watchUpToDate: (onUpToDate: OnUpToDate) => () => void;
    /** Connects, instead of whatever was connected before. Returns how to turn it off. */
    turnOn: (options: Omit<AppConnectionOptions, 'onUpToDate'>) => () => void;
  }>;

/**
 * Holds the app's one connection, or none. Until it is turned on, it does
 * nothing at all. If it is turned on and off at once, as React does in
 * development, nothing connects.
 */
export function createSyncSwitch(load = loadSyncCode): SyncSwitch {
  const watchers = new Set<() => void>();
  const upToDateWatchers = new Set<OnUpToDate>();
  let state: AppSyncState = { status: 'off' };
  let current: Readonly<{ retry: () => void; stop: () => void }> | undefined;

  function setState(next: AppSyncState) {
    state = next;
    [...watchers].forEach((watcher) => watcher());
  }

  function start(options: Omit<AppConnectionOptions, 'onUpToDate'>): NonNullable<typeof current> {
    let connection: SyncConnection | undefined;
    let cancelTimer: (() => void) | undefined;
    let isStopped = false;
    let isOpening = false;

    async function open() {
      cancelTimer = undefined;
      isOpening = true;
      await loadAndConnect();
      isOpening = false;
    }

    async function loadAndConnect() {
      setState({ status: 'connecting' });
      let createAppConnection: Awaited<ReturnType<typeof load>>;
      try {
        // What loads after the limit isn't used here: the next try gets it at once.
        createAppConnection = await withTimeLimit(LOAD_LIMIT_MS, load);
      } catch (error) {
        console.error('The sync code could not be loaded', error);
        if (!isStopped) {
          cancelTimer = setRealTimer(() => void open(), LOAD_AGAIN_MS);
          setState({
            status: 'waiting',
            reason: isOnline() ? 'notLoaded' : 'noConnection',
            retryAt: Date.now() + LOAD_AGAIN_MS,
          });
        }
        return;
      }
      if (isStopped) {
        return;
      }
      try {
        const opened = createAppConnection({
          ...options,
          onUpToDate: (isStillUpToDate) =>
            [...upToDateWatchers].forEach((watcher) => watcher(isStillUpToDate)),
        });
        connection = opened;
        opened.watch(() => setState(opened.getState()));
        setState(opened.getState());
      } catch (error) {
        // Our own mistake: another try would probably fail too, so only the person asks for it.
        console.error('The sync connection could not start', error);
        setState({ status: 'stopped', reason: 'invalid' });
      }
    }

    void open();
    return {
      retry() {
        if (connection !== undefined) {
          connection.retry();
        } else if (!isOpening) {
          cancelTimer?.();
          void open();
        }
      },
      stop() {
        isStopped = true;
        cancelTimer?.();
        connection?.stop();
      },
    };
  }

  return {
    getState: () => state,
    watch(onChange) {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
    watchUpToDate(onUpToDate) {
      upToDateWatchers.add(onUpToDate);
      return () => upToDateWatchers.delete(onUpToDate);
    },
    retry: () => current?.retry(),
    turnOn(options) {
      current?.stop();
      const started = start(options);
      current = started;
      return () => {
        if (current === started) {
          started.stop();
          current = undefined;
          setState({ status: 'off' });
        }
      };
    },
  };
}
