import type { AppConnectionOptions } from './app-connection';
import type { SyncConnection, SyncState } from './connection';
import { loadSyncCode } from './load-sync-code';
import { setRealTimer } from './waits';

/** How long until it tries again to load the sync code, which on web is a file of its own. */
export const LOAD_AGAIN_MS = 30_000;

export type SyncSwitch = Pick<SyncConnection, 'getState' | 'watch' | 'retry'> &
  Readonly<{
    /** Connects, instead of whatever was connected before. Returns how to turn it off. */
    turnOn: (options: AppConnectionOptions) => () => void;
  }>;

/**
 * Holds the app's one connection, or none. Until it is turned on, it does
 * nothing at all. If it is turned on and off at once, as React does in
 * development, nothing connects.
 */
export function createSyncSwitch(load = loadSyncCode): SyncSwitch {
  const watchers = new Set<() => void>();
  let state: SyncState = { status: 'off' };
  let current: Readonly<{ retry: () => void; stop: () => void }> | undefined;

  function setState(next: SyncState) {
    state = next;
    [...watchers].forEach((watcher) => watcher());
  }

  function start(options: AppConnectionOptions): NonNullable<typeof current> {
    let connection: SyncConnection | undefined;
    let cancelTimer: (() => void) | undefined;
    let isStopped = false;

    async function open() {
      cancelTimer = undefined;
      setState({ status: 'connecting' });
      let createAppConnection: Awaited<ReturnType<typeof load>>;
      try {
        createAppConnection = await load();
      } catch (error) {
        console.error('The sync code could not be loaded', error);
        if (!isStopped) {
          cancelTimer = setRealTimer(() => void open(), LOAD_AGAIN_MS);
          setState({
            status: 'waiting',
            reason: 'noConnection',
            retryAt: Date.now() + LOAD_AGAIN_MS,
          });
        }
        return;
      }
      if (isStopped) {
        return;
      }
      try {
        const opened = createAppConnection(options);
        connection = opened;
        opened.watch(() => setState(opened.getState()));
        setState(opened.getState());
      } catch (error) {
        // Our own mistake: another try would fail too, and could leave one more half made.
        console.error('The sync connection could not start', error);
        setState({ status: 'stopped', reason: 'invalid' });
      }
    }

    void open();
    return {
      retry() {
        if (connection !== undefined) {
          connection.retry();
        } else if (cancelTimer !== undefined) {
          cancelTimer();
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
