import type { AppStore } from '@/store/create-store';
import type { DeviceStorage } from '@/store/device-storage';
import { createFirstRelay, createRelay, type Relay } from '@/store/relay';
import { copyToRelay } from '@/store/relay-copy';
import { MOCK_ID_PREFIX } from '@/store/synced-data';

import type { SyncAccess } from './access';
import { createDailyAttempts } from './daily-attempts';
import { openLink, type SyncLink } from './link';
import type { LostRecipe } from './lost-recipes';
import {
  afterAsking,
  afterConnection,
  connectsOnReturn,
  dayOf,
  NO_TROUBLE,
  react,
  type StopReason,
  type SyncEvent,
  type WaitReason,
} from './policy';
import type { SyncProgress } from './scheduler';
import type { Surroundings } from './surroundings';

/** How long the app may be hidden before it disconnects. Coming back later counts as opening it. */
export const HIDDEN_LIMIT_MS = 60_000;
/** If this device's clock moves this much against the other one, someone set it or the device slept. */
const CLOCK_MOVED_MS = 30_000;

export type SyncState =
  | Readonly<{ status: 'off' }>
  | Readonly<{ status: 'connecting' }>
  /**
   * The first time in this space. `total` is 0 while it downloads, and to the end if
   * all that is left goes in one part. Then it is the recipes on this device, of
   * which the server has `done`.
   */
  | Readonly<{ status: 'firstSync'; done: number; total: number; hasProblem: boolean }>
  | Readonly<{
      /** Connected. All is up to date unless one of the others says no. */
      status: 'synced';
      isWorking: boolean;
      /** Recipes still to upload, after a long time offline for example. */
      recipesLeft: number;
      /** Some changes wait until then (ms), as their time is too far ahead: a clock is or was wrong. */
      heldUntil?: number;
      /** The last exchange failed. It is tried again by itself. */
      hasProblem: boolean;
    }>
  | Readonly<{
      status: 'waiting';
      reason: WaitReason | 'hidden';
      /** When it tries again by itself (ms, by this device's clock). None while the app is hidden. */
      retryAt?: number;
    }>
  /** It doesn't try again by itself while the app stays open. */
  | Readonly<{ status: 'stopped'; reason: StopReason }>;

export type SyncConnection = Readonly<{
  /** The same object until something changes. */
  getState: () => SyncState;
  /** Calls back after each change of the state. Returns a way to stop. */
  watch: (onChange: () => void) => () => void;
  /**
   * The person asks to try now. It forgets earlier failures and is not one of the
   * day's attempts. Does nothing while connected, connecting or hidden,
   * nor once the space is deleted: it never comes back, and the answer would hide why.
   */
  retry: () => void;
  /** Ends it for good and keeps all local data. For another space, or to go on, make a new one. */
  stop: () => void;
}>;

export type ConnectionOptions = Readonly<{
  store: AppStore;
  /** The store's own: `merge` makes deletions win and `save` writes to the device. */
  storage: Pick<DeviceStorage, 'merge' | 'save'>;
  access: SyncAccess;
  surroundings: Surroundings;
  /** See `ExchangeAccess`. */
  onRecipesLost: (recipes: readonly LostRecipe[]) => void;
  /**
   * Called once for each connection, when the server has just said that this device has all that
   * it has. That isn't true for long, so ask `isStillUpToDate` again right before anything that
   * depends on it. `synced` is not enough: later exchanges don't wait for the server's answer.
   */
  onUpToDate?: (isStillUpToDate: () => boolean) => void;
}>;

/**
 * Keeps this device, or this tab, connected to its space while the app is in
 * view, from now until `stop`. What to do after each failure is in `policy.ts`,
 * and a single connection in `link.ts`.
 */
export function createSyncConnection({
  store,
  storage,
  access,
  surroundings,
  onRecipesLost,
  onUpToDate,
}: ConnectionOptions): SyncConnection {
  const { now, monotonicNow, setTimer, isVisible } = surroundings;
  const attempts = createDailyAttempts(surroundings.storage, now);
  const watchers = new Set<() => void>();
  let state: SyncState = { status: 'connecting' };
  let isStopped = false;
  let memory = NO_TROUBLE;
  /** Kept between connections, so that nothing is downloaded twice. */
  let relay: Relay | undefined;
  let isFirstSync = false;
  let link: SyncLink | undefined;
  let nextTry: Readonly<{ at: number; waitMs: number }> | undefined;
  let cancelRetry: (() => void) | undefined;
  let hidden: Readonly<{ at: number; monotonicAt: number; cancel: () => void }> | undefined;
  let cameOnline = false;
  /** Both clocks when the last attempt failed. */
  let failedAt = { now: now(), monotonic: monotonicNow() };

  function setState(next: SyncState) {
    state = next;
    for (const watcher of [...watchers]) {
      try {
        watcher();
      } catch (error) {
        console.error('The sync state could not be shown', error);
      }
    }
  }

  function getRelay(serverNow: number, spaceCreatedAt?: number): Relay {
    if (relay === undefined) {
      isFirstSync = !access.firstSyncDone();
      const create = isFirstSync ? createFirstRelay : createRelay;
      const created = create(spaceCreatedAt, access.spaceId);
      if (!isFirstSync && !memory.startsEmpty) {
        copyToRelay(store, created, serverNow);
      }
      relay = created;
    }
    return relay;
  }

  function showProgress({ isWorking, recipesLeft, heldUntil, error }: SyncProgress) {
    const hasProblem = error !== undefined;
    if (!isWorking && !hasProblem) {
      isFirstSync = false;
    }
    if (isFirstSync) {
      const total = access.firstSyncDone() ? store.getRowIds('recipes').length : 0;
      setState({ status: 'firstSync', done: Math.max(0, total - recipesLeft), total, hasProblem });
    } else if (state.status === 'synced' || !isWorking || recipesLeft > 0) {
      setState({ status: 'synced', isWorking, recipesLeft, heldUntil, hasProblem });
    }
    // Otherwise it has just connected, and doesn't know yet whether anything is missing.
  }

  function hasClockMoved(): boolean {
    const passed = now() - failedAt.now;
    return Math.abs(passed - (monotonicNow() - failedAt.monotonic)) > CLOCK_MOVED_MS;
  }

  function follow(event: SyncEvent) {
    const reaction = react(memory, event, { now: now(), random: surroundings.random });
    ({ memory } = reaction);
    if (reaction.needsNewRelay) {
      relay = undefined;
    }
    if (reaction.next === 'stop') {
      setState({ status: 'stopped', reason: reaction.reason });
      return;
    }
    // Without attempts left, what the person has to know is still that the clock is wrong.
    // Only an answer can say that it no longer is: a device that slept looks like a clock that moved.
    const isClockStillWrong =
      event === 'dailyConnections' && state.status === 'waiting' && state.reason === 'wrongClock';
    failedAt = { now: now(), monotonic: monotonicNow() };
    nextTry = { at: now() + reaction.delayMs, waitMs: reaction.delayMs };
    planRetry();
    setState({
      status: 'waiting',
      reason: isClockStillWrong ? 'wrongClock' : reaction.reason,
      retryAt: nextTry.at,
    });
  }

  /** The wait is a duration, so a clock that jumps can't make it longer. */
  function waitLeft(): number {
    return nextTry === undefined ? 0 : Math.min(Math.max(0, nextTry.at - now()), nextTry.waitMs);
  }

  function planRetry() {
    cancelRetry?.();
    cancelRetry = undefined;
    if (nextTry !== undefined && hidden === undefined) {
      const left = waitLeft();
      nextTry = { at: now() + left, waitMs: left };
      cancelRetry = setTimer(() => connect(), left);
    }
  }

  /** Whether an attempt that nobody asked for may start. If not, says why. */
  function mayConnectAlone(): boolean {
    if (surroundings.isOnline() && attempts.take()) {
      return true;
    }
    follow(surroundings.isOnline() ? 'dailyConnections' : 'noConnection');
    return false;
  }

  function connect(isAsked = false) {
    nextTry = undefined;
    planRetry();
    if (store.getRowIds('recipes').some((id) => id.startsWith(MOCK_ID_PREFIX))) {
      follow('mockRecipes');
      return;
    }
    if (!isAsked && !mayConnectAlone()) {
      return;
    }
    memory = afterConnection(memory, 0, now());
    // Before saying it: whoever hears it may ask to try again, or to stop.
    link = openLink({
      store,
      access,
      surroundings,
      getRelay,
      partSize: memory.partSize,
      merge: storage.merge,
      saveToDisk: storage.save,
      onRecipesLost,
      onUpToDate,
      onProgress: showProgress,
      onOpen() {
        if (isFirstSync) {
          setState({ status: 'firstSync', done: 0, total: 0, hasProblem: false });
        }
      },
      onEnd(event, goodMs) {
        link = undefined;
        memory = afterConnection(memory, goodMs, now());
        follow(event);
      },
    });
    setState({ status: 'connecting' });
  }

  function disconnect() {
    if (link !== undefined) {
      memory = afterConnection(memory, link.close(), now());
      link = undefined;
    }
  }

  function waitHidden() {
    disconnect();
    setState({ status: 'waiting', reason: 'hidden', retryAt: undefined });
  }

  function onHide() {
    const cancel = setTimer(() => {
      if (link !== undefined) {
        waitHidden();
      }
    }, HIDDEN_LIMIT_MS);
    cameOnline = false;
    hidden = { at: now(), monotonicAt: monotonicNow(), cancel };
    planRetry();
  }

  function onShow({ at, monotonicAt, cancel }: NonNullable<typeof hidden>) {
    cancel();
    hidden = undefined;
    // Phones stop timers in the background, and perhaps one of the clocks too.
    const wasAway = Math.max(now() - at, monotonicNow() - monotonicAt) >= HIDDEN_LIMIT_MS;
    if (link !== undefined && !wasAway) {
      link.check();
    } else if (link !== undefined || isWorthTrying(wasAway)) {
      disconnect();
      connect();
    } else {
      planRetry();
      if (state.status === 'waiting' && nextTry !== undefined && nextTry.at !== state.retryAt) {
        setState({ ...state, retryAt: nextTry.at });
      }
    }
  }

  /** Whether to connect now that the app is shown, if it isn't connected. */
  function isWorthTrying(wasAway: boolean): boolean {
    if (state.status !== 'waiting' && state.status !== 'stopped') {
      return false;
    }
    if (state.reason === 'hidden') {
      return true;
    }
    const connects = connectsOnReturn(state.reason, {
      wasAway,
      cameOnline,
      clockMoved: hasClockMoved(),
      isAnotherDay: dayOf(now()) !== dayOf(failedAt.now),
      leftMs: waitLeft(),
      earlyTries: memory.earlyTries,
    });
    if (connects && !wasAway && !cameOnline) {
      memory = { ...memory, earlyTries: memory.earlyTries + 1 };
    }
    return connects;
  }

  function onVisibilityChange() {
    if (!isVisible() && hidden === undefined) {
      onHide();
    } else if (isVisible() && hidden !== undefined) {
      onShow(hidden);
    }
  }

  function onOnline() {
    if (hidden !== undefined) {
      cameOnline = true;
    } else if (state.status === 'waiting' && state.reason === 'noConnection') {
      connect();
    }
  }

  const stopWatching = [
    surroundings.watchVisibility(onVisibilityChange),
    surroundings.watchOnline(onOnline),
  ];
  function stop() {
    if (isStopped) {
      return;
    }
    isStopped = true;
    disconnect();
    nextTry = undefined;
    planRetry();
    hidden?.cancel();
    stopWatching.forEach((stopOne) => stopOne());
    relay = undefined;
    setState({ status: 'off' });
    watchers.clear();
  }

  try {
    if (isVisible()) {
      connect();
    } else {
      onHide();
      waitHidden();
    }
  } catch (error) {
    // Nobody gets this connection, so nobody else could stop what is left of it.
    stop();
    throw error;
  }

  return {
    getState: () => state,
    watch(onChange) {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
    retry() {
      const isDeleted = state.status === 'stopped' && state.reason === 'spaceDeleted';
      if (isStopped || link !== undefined || hidden !== undefined || isDeleted) {
        return;
      }
      memory = afterAsking(memory);
      connect(true);
    },
    stop,
  };
}
