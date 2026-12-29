import { SYNC_PING } from '@apps/shared';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';

import { type ContentHashes, readServerHashes } from '@/store/first-sync';
import type { Relay } from '@/store/relay';
import { hasRoomForPhoto } from '@/store/space-room';

import type { SyncAccess, TicketAnswer } from './access';
import { createSyncChannel } from './channel';
import { NotConfirmedError } from './delivery';
import { eventOfClose, eventOfError, type SyncEvent } from './policy';
import {
  createSyncScheduler,
  type SchedulerAccess,
  type SyncProgress,
  type SyncScheduler,
} from './scheduler';
import { createServerClock, isClockWrong } from './server-clock';
import { createSocketGate, type SocketGate } from './socket-gate';
import type { Surroundings } from './surroundings';

/** How long to wait for the ticket, and then for the socket to open. */
export const CONNECT_LIMIT_MS = 20_000;
/**
 * How long the room has to answer each question. A first download may be some MB
 * in one answer, so not less; the scheduler waits 3 minutes for several of them.
 */
export const ANSWER_LIMIT_S = 120;
/** How long nothing may arrive after a ping. A part may be on its way before the answer. */
export const SILENCE_LIMIT_MS = 60_000;
/** For how long after the server says that this device has everything that still counts as true. */
export const UP_TO_DATE_LIMIT_MS = 30_000;
/** If this device's clock moves this much against the other one, someone set it or the device slept. */
const CLOCK_JUMP_MS = 60_000;

/**
 * See `ConnectionOptions`. `hasRoom` says whether the row of one more photo fits in the space, and goes
 * through all of it.
 */
export type OnUpToDate = (isStillUpToDate: () => boolean, hasRoom: () => boolean) => void;

type LinkOptions = Pick<
  SchedulerAccess,
  'store' | 'merge' | 'saveToDisk' | 'onRecipesLost' | 'onProgress'
> &
  Readonly<{
    access: SyncAccess;
    surroundings: Surroundings;
    /**
     * The relay to connect. `serverNow` is the server's clock (ms), and `spaceCreatedAt` when the
     * space was created, if the server said it.
     */
    getRelay: (serverNow: number, spaceCreatedAt?: number) => Relay;
    partSize: number;
    onOpen: () => void;
    /** See `ConnectionOptions`. */
    onUpToDate?: OnUpToDate;
    /** It ended by itself, and everything is already closed. Never called after `close`. */
    onEnd: (event: SyncEvent, goodMs: number) => void;
  }>;

export type SyncLink = Readonly<{
  /** Checks now that the other side is there. Call it when the app is shown again. */
  check: () => void;
  /**
   * Ends it at once, without waiting for anything. Returns how long it went on
   * after its first finished exchange (ms), or 0.
   */
  close: () => number;
}>;

/**
 * One connection, from the ticket to the end: TinyBase's client on the relay, the
 * scheduler and the pings. It is never used again: each attempt makes a new one.
 */
export function openLink({
  access,
  surroundings,
  getRelay,
  partSize,
  onOpen,
  onEnd,
  onProgress,
  onUpToDate,
  ...schedulerAccess
}: LinkOptions): SyncLink {
  const { now, monotonicNow, setTimer } = surroundings;
  const waiting = new AbortController();
  let isOver = false;
  /** One at a time: the limit for connecting, and then the next check. */
  let cancelTimer: (() => void) | undefined;
  let gate: SocketGate | undefined;
  let destroySynchronizer: (() => Promise<unknown>) | undefined;
  let scheduler: SyncScheduler | undefined;
  /** When the first exchange finished. */
  let goodSince: number | undefined;
  let check = () => {};
  // Until the scheduler says otherwise: TinyBase already exchanges things when it starts.
  let isSending = true;

  function setOnlyTimer(action: () => void, ms: number) {
    cancelTimer?.();
    cancelTimer = setTimer(action, ms);
  }

  function close(): number {
    isOver = true;
    cancelTimer?.();
    waiting.abort();
    scheduler?.stop();
    gate?.end(); // Before the next line, which would wait for the answers on their way.
    destroySynchronizer?.().catch(() => undefined);
    return goodSince === undefined ? 0 : monotonicNow() - goodSince;
  }

  function end(event: SyncEvent) {
    if (!isOver) {
      onEnd(event, close());
    }
  }

  async function connect() {
    await Promise.resolve(); // So that `onEnd` never runs before the caller has the link.
    if (isOver) {
      return;
    }
    setOnlyTimer(() => end('noConnection'), CONNECT_LIMIT_MS);
    const askedAt = now();
    let answer: TicketAnswer;
    try {
      answer = await access.getTicket(waiting.signal);
    } catch {
      end('noConnection');
      return;
    }
    if (isOver) {
      return;
    }
    if ('error' in answer) {
      end(answer.error === 'revoked' ? 'revoked' : 'dailyConnections');
      return;
    }
    if (isClockWrong(answer.serverTime, askedAt, now())) {
      end('wrongClock');
      return;
    }
    const serverNow = createServerClock(answer.serverTime, monotonicNow);
    await openWith(answer.ticket, getRelay(serverNow(), answer.spaceCreatedAt), serverNow);
  }

  async function openWith(ticket: string, relay: Relay, serverNow: () => number) {
    let serverHashes: ContentHashes | undefined;
    /** When the first ping without any answer was sent. */
    let askedAt: number | undefined;
    const clockDifference = now() - serverNow();

    const opened = createSocketGate(surroundings.openSocket(ticket), {
      onMessage: () => (askedAt = undefined),
      onClose: (code) => end(eventOfClose(code, isSending)),
    });
    gate = opened;
    setOnlyTimer(() => end('noConnection'), CONNECT_LIMIT_MS);
    const synchronizer = await createWsSynchronizer(
      relay,
      opened.socket,
      ANSWER_LIMIT_S,
      undefined,
      (_from, id, message, body) => {
        serverHashes = readServerHashes(id, message, body) ?? serverHashes;
      },
      (error) => end(eventOfError(error)),
    );
    destroySynchronizer = () => synchronizer.destroy();
    if (isOver) {
      await synchronizer.destroy();
      return;
    }
    const channel = createSyncChannel(synchronizer, () => serverHashes);

    check = () => {
      const isSilent =
        askedAt !== undefined && monotonicNow() - askedAt >= SILENCE_LIMIT_MS && channel.isIdle();
      const jumped = Math.abs(now() - serverNow() - clockDifference) > CLOCK_JUMP_MS;
      if (isSilent || jumped) {
        end('noConnection'); // The next one asks for the server's time again.
        return;
      }
      if (surroundings.isVisible()) {
        opened.send(SYNC_PING.request);
        askedAt ??= monotonicNow();
      }
      setOnlyTimer(check, SYNC_PING.everyMs);
    };
    setOnlyTimer(check, SYNC_PING.everyMs);
    onOpen();
    if (isOver) {
      return;
    }

    await synchronizer.startSync();
    if (isOver) {
      return;
    }
    scheduler = createSyncScheduler({
      ...schedulerAccess,
      relay,
      channel,
      now,
      serverNow,
      setTimer,
      onFirstSyncDone: access.markFirstSyncDone,
      onProgress(progress: SyncProgress) {
        if (progress.error instanceof NotConfirmedError) {
          end('notConfirmed'); // Asking again with the same relay would not change anything.
          return;
        }
        isSending = progress.isWorking;
        if (!progress.isWorking && progress.error === undefined) {
          goodSince ??= monotonicNow();
        }
        onProgress(progress);
      },
      onUpToDate(isAllCopied) {
        const saidAt = { now: now(), monotonic: monotonicNow() };
        // Nobody can tell a connection that died in silence, as when the device sleeps. In a
        // sleeping device the monotonic clock may stop, and the other one may be set.
        const isRecent = (passed: number) => passed >= 0 && passed <= UP_TO_DATE_LIMIT_MS;
        onUpToDate?.(
          () =>
            !isOver &&
            isAllCopied() &&
            isRecent(now() - saidAt.now) &&
            isRecent(monotonicNow() - saidAt.monotonic),
          () => hasRoomForPhoto(relay),
        );
      },
    });
    scheduler.setPartSize(partSize);
  }

  connect().catch((error: unknown) => {
    if (!isOver) {
      // Only the kind of error: its text may have the address, with the ticket.
      console.error('Sync could not connect', error instanceof Error ? error.name : 'unknown');
      end('invalid');
    }
  });

  return { check: () => check(), close };
}
