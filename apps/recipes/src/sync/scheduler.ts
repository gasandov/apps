import { needsFirstDownload } from '@/store/relay';
import { PART_SIZE } from '@/store/upload-parts';

import type { SyncChannel } from './channel';
import { createDelivery, hashOf } from './delivery';
import { createExchange, type ExchangeAccess } from './exchange';
import { type FirstSyncAccess, runFirstSync } from './first-download';
import { createWaits, type SetTimer, setRealTimer } from './waits';

/** How long it stays quiet after a change before an exchange starts. */
export const QUIET_MS = 1_000;
/** How long a change waits at most, while others keep coming. */
export const MAX_WAIT_MS = 5_000;
/** After an error, twice as long each time. */
export const FIRST_RETRY_MS = 10_000;
export const LONGEST_RETRY_MS = 10 * 60_000;
/**
 * How long it waits at most to look at held changes again. Their time may be
 * years away, and `setTimeout` runs at once if asked for more than 24.8 days.
 * Also, someone may correct the clock meanwhile. Looking costs almost nothing.
 */
export const LONGEST_HOLD_MS = 60 * 60_000;

export type SyncProgress = Readonly<{
  isWorking: boolean;
  /** Recipes still to upload. May count some that have nothing new. */
  recipesLeft: number;
  /** Set if some changes wait because their time is too far ahead: a clock is or was wrong. */
  heldUntil?: number;
  /** Why the last exchange failed. It is tried again by itself. */
  error: unknown;
}>;

export type SchedulerAccess = ExchangeAccess &
  FirstSyncAccess &
  Readonly<{
    /** The connection of `relay`, already started. */
    channel: SyncChannel;
    onProgress: (progress: SyncProgress) => void;
    /**
     * The saved store has all that the server had a moment ago, which has just said so. Called
     * once, after the first exchange that ends like that. `isAllCopied` says whether what has
     * arrived since then is in the saved store too.
     */
    onUpToDate?: (isAllCopied: () => boolean) => void;
    setTimer?: SetTimer;
  }>;

export type SyncScheduler = Readonly<{
  /** For smaller parts, from the next one on (characters). */
  setPartSize: (size: number) => void;
  /** Ends everything. To go on, make another one, with the same relay or a new one. */
  stop: () => void;
}>;

/**
 * Keeps the saved store and the connected relay equal (decision 0028): one
 * exchange when it starts, and one after each change on either side.
 *
 * It belongs to one connection and one tab, and shares nothing with others. With
 * several tabs open, each one that connects has its own relay and scheduler.
 * They may send the same changes twice, which changes nothing the second time,
 * and any of them may close at any moment. A tab that doesn't connect gets the
 * changes through the saved data, as always.
 */
export function createSyncScheduler({
  channel,
  saveToDisk,
  onFirstSyncDone,
  onProgress,
  onUpToDate,
  setTimer = setRealTimer,
  ...access
}: SchedulerAccess): SyncScheduler {
  const { store, relay, now } = access;
  const waits = createWaits(setTimer);
  const delivery = createDelivery(relay, channel, waits);
  let isWriting = false;
  const exchange = createExchange(access, delivery, (action) => {
    waits.check(); // Whatever was waiting to write must not do it any more.
    isWriting = true;
    try {
      action();
    } finally {
      isWriting = false;
    }
  });

  let partSize = PART_SIZE;
  let isStopped = false;
  let wasUpToDate = false;
  let isRunning = false;
  let progress: SyncProgress = {
    isWorking: false,
    recipesLeft: 0,
    heldUntil: undefined,
    error: undefined,
  };
  let cancelTimer: (() => void) | undefined;
  /** When the first change that no exchange has seen was made. The first exchange starts at once. */
  let changedAt: number | undefined = -Infinity;
  let failures = 0;
  let retryAt = 0;

  function report(change: Partial<SyncProgress>) {
    const next = { ...progress, ...change };
    const isSame =
      next.isWorking === progress.isWorking &&
      next.recipesLeft === progress.recipesLeft &&
      next.heldUntil === progress.heldUntil &&
      next.error === progress.error;
    if (isStopped || isSame) {
      return;
    }
    progress = next;
    try {
      onProgress(next);
    } catch (error) {
      console.error('The sync progress could not be shown', error);
    }
  }

  /**
   * How long until the next exchange; undefined if there is no reason for one.
   * After an error, held changes wait for the next try, however old they are.
   */
  function nextDelay(): number | undefined {
    const heldFor = exchange.heldFor();
    const delays = [
      ...(changedAt === undefined ? [] : [between(0, changedAt + MAX_WAIT_MS - now(), QUIET_MS)]),
      ...(failures === 0 ? [] : [between(0, retryAt - now(), LONGEST_RETRY_MS)]),
      ...(heldFor === undefined || failures > 0
        ? []
        : [between(QUIET_MS, heldFor, LONGEST_HOLD_MS)]),
    ];
    return delays.length === 0 ? undefined : Math.min(...delays);
  }

  function plan() {
    if (isStopped || isRunning) {
      return; // It plans the next one when it ends.
    }
    cancelTimer?.();
    const delay = nextDelay();
    cancelTimer = delay === undefined ? undefined : setTimer(() => void run(), delay);
  }

  /** At the start and at the end. */
  async function confirmIfLarge() {
    if (delivery.unconfirmed() > partSize / 2) {
      await delivery.confirm();
    }
  }

  async function receive() {
    await exchange.receive();
    waits.check();
  }

  /** Returns whether that was all. */
  function sendPart(): boolean {
    const { done, recipesLeft } = exchange.send(partSize);
    report({ recipesLeft });
    return done;
  }

  async function exchangeAll() {
    for (let isDone = false, isFirst = true; !isDone; isFirst = false) {
      if (needsFirstDownload(relay)) {
        await runFirstSync(
          { store, relay, channel, delivery, waits },
          { saveToDisk, onFirstSyncDone },
          receive,
          () => (isDone = sendPart()),
        );
      } else {
        await receive();
        // Before each part, however small the last one was: TinyBase would join it with what is
        // still on its way, and the room refuses a whole message.
        await (isFirst ? confirmIfLarge() : delivery.confirm());
        await waits.until(channel.isIdle, channel.watch);
        isDone = sendPart();
      }
      await receive();
      await delivery.offer();
    }
    if (wasUpToDate) {
      await confirmIfLarge();
    } else {
      // What comes with the answer may need one more exchange, which is confirmed too.
      await delivery.confirm();
    }
  }

  async function run() {
    isRunning = true;
    cancelTimer = undefined;
    changedAt = undefined;
    report({ isWorking: true });
    let error: unknown;
    try {
      await exchangeAll();
      failures = 0;
    } catch (caught) {
      error = caught ?? new Error('Sync failed');
      failures++;
      retryAt = now() + Math.min(FIRST_RETRY_MS * 2 ** (failures - 1), LONGEST_RETRY_MS);
    }
    isRunning = false;
    if (isStopped) {
      return;
    }
    const heldFor = exchange.heldFor();
    report({
      isWorking: false,
      heldUntil: heldFor === undefined ? undefined : now() + heldFor,
      error,
    });
    if (error === undefined && !wasUpToDate && !isStopped && exchange.isAllCopied()) {
      wasUpToDate = true;
      try {
        onUpToDate?.(exchange.isAllCopied);
      } catch (thrown) {
        console.error('What follows an exchange failed', thrown);
      }
    }
    plan();
  }

  /** Calls `plan` after each change that isn't from an exchange. Not every transaction is one. */
  function watch(watched: WatchedStore): () => void {
    let lastHash = hashOf(watched);
    const listenerId = watched.addDidFinishTransactionListener(() => {
      const hash = hashOf(watched);
      if (hash !== lastHash) {
        lastHash = hash;
        if (!isWriting) {
          changedAt ??= now();
          plan();
        }
      }
    });
    return () => watched.delListener(listenerId);
  }

  const stopWatching = [watch(store), watch(relay)];
  plan();

  return {
    setPartSize(size) {
      partSize = size;
    },
    stop() {
      isStopped = true;
      cancelTimer?.();
      stopWatching.forEach((stop) => stop());
      waits.end();
    },
  };
}

/** What the saved store and the relay have in common, whatever their schemas. */
interface WatchedStore {
  getMergeableContentHashes(): [number, number];
  addDidFinishTransactionListener(listener: () => void): string;
  delListener(listenerId: string): unknown;
}

const between = (least: number, value: number, most: number) =>
  Math.min(Math.max(least, value), most);
