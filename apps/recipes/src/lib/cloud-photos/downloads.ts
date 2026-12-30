import { type SetTimer, setRealTimer } from '@/sync/waits';

import type { PhotoAnswer, PhotoErrorKind, PhotoFile } from './client';

/** How many at once: a phone and the server cope, and 900 thumbnails still take a few minutes. */
export const AT_ONCE = 3;

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** After each failure in a row; the last one from then on. */
type Waits = readonly number[];
const SOON: Waits = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR, DAY];
const LATER: Waits = [30 * MINUTE, 2 * HOUR, 6 * HOUR, DAY];
const PAUSES: Waits = [30 * SECOND, 2 * MINUTE, 10 * MINUTE, 30 * MINUTE, HOUR];

type Trouble = PhotoErrorKind | 'not_saved';

/**
 * What waits after each failure: that photo, all of them, or both. A photo that always fails waits by
 * itself too, or it would stop the others for ever. The limit and a device that is out have their own way.
 */
const WAITS: Readonly<
  Record<Exclude<Trouble, 'daily_limit' | 'revoked'>, Readonly<{ photo?: Waits; all?: Waits }>>
> = {
  not_there: { photo: LATER },
  not_a_photo: { photo: LATER },
  cut: { photo: SOON, all: PAUSES },
  offline: { photo: SOON, all: PAUSES },
  unavailable: { photo: SOON, all: PAUSES },
  old_server: { all: [DAY] },
  // The device may be full, and each try is a download that counts.
  not_saved: { all: [10 * MINUTE, HOUR] },
};

/** So that not all devices ask again in the first second of the day. */
const DAY_SPREAD_MS = 15 * MINUTE;
/** No wait is longer. One that seems to be is of a clock that was set back. */
const LONGEST_MS = DAY + DAY_SPREAD_MS;
/** Someone who opens a recipe asks for its photo again, but not all the time. */
const ASK_AGAIN_MS = MINUTE;

const waitAfter = (waits: Waits, failures: number): number =>
  waits[Math.min(failures, waits.length) - 1] ?? DAY;

/** Where the photos of a space come from while this device is connected to it. */
export type PhotoSource = Readonly<{
  /** Never rejects. */
  ask: (file: PhotoFile, signal: AbortSignal) => Promise<PhotoAnswer>;
  /** The server's clock (ms), whose day the limits go by. */
  serverNow: () => number | undefined;
}>;

/** The photos kept on this device. */
export type PhotoKeeper = Readonly<{
  isKept: (file: PhotoFile) => Promise<boolean>;
  /** Whole or not at all. */
  keep: (file: PhotoFile, bytes: Uint8Array<ArrayBuffer>) => Promise<void>;
  /** Runs `action` once no other tab is doing the same with that photo. */
  inTurn: <Result>(
    file: PhotoFile,
    signal: AbortSignal,
    action: () => Promise<Result>,
  ) => Promise<Result>;
}>;

export type DownloadsOptions = Readonly<{
  keeper: PhotoKeeper;
  /** Those that this device lacks now, the most urgent first. */
  wanted: () => readonly PhotoFile[];
  onKept: (file: PhotoFile) => void;
  /** After any change of what `isComing` says. */
  onChange: () => void;
  /** Only tests change them. */
  now?: () => number;
  setTimer?: SetTimer;
  random?: () => number;
}>;

const keyOf = ({ photoId, size }: PhotoFile) => `${photoId} ${size}`;

type Failed = Readonly<{ failures: number; at: number; until: number }>;

/**
 * Downloads the photos that this device lacks, a few at once and only while there is a source. One
 * that doesn't come is asked for again, each time later. Whatever the server counts has a longer
 * wait, so that failures never use up the photos of the day.
 */
export function createDownloads({
  keeper,
  wanted,
  onKept,
  onChange,
  now = Date.now,
  setTimer = setRealTimer,
  random = Math.random,
}: DownloadsOptions) {
  let source: PhotoSource | undefined;
  /** Aborted when this device leaves the space. */
  let stay = new AbortController();
  let running = new Set<string>();
  const failed = new Map<string, Failed>();
  let pause: (Failed & Readonly<{ isOffline: boolean }>) | undefined;
  let isOut = false;
  let cancelTimer: (() => void) | undefined;

  const isOver = ({ until }: Failed, time = now()) => until <= time || until > time + LONGEST_MS;
  const isWaiting = (key: string, time?: number) => {
    const failure = failed.get(key);
    return failure !== undefined && !isOver(failure, time);
  };
  const isPaused = (time?: number) => isOut || (pause !== undefined && !isOver(pause, time));

  function pauseAll(ms: number, isOffline = false, failures = 1) {
    const at = now();
    pause = { at, until: at + ms, failures, isOffline };
  }

  function noteTrouble(key: string, trouble: Trouble) {
    if (trouble === 'revoked') {
      isOut = true;
      return;
    }
    if (trouble === 'daily_limit') {
      const left = DAY - ((source?.serverNow() ?? now()) % DAY);
      pauseAll(left + random() * DAY_SPREAD_MS);
      return;
    }
    const { photo, all } = WAITS[trouble];
    const at = now();
    if (photo !== undefined) {
      const failures = (failed.get(key)?.failures ?? 0) + 1;
      failed.set(key, { failures, at, until: at + waitAfter(photo, failures) });
    }
    // Those that were already on their way tell nothing new.
    if (all !== undefined && !isPaused(at)) {
      const failures = (pause?.failures ?? 0) + 1;
      pauseAll(waitAfter(all, failures), trouble === 'offline', failures);
    }
  }

  async function get(
    file: PhotoFile,
    { ask }: PhotoSource,
    signal: AbortSignal,
  ): Promise<'kept' | Trouble> {
    try {
      return await keeper.inTurn(file, signal, async () => {
        if (await keeper.isKept(file)) {
          return 'kept'; // Another tab brought it.
        }
        const answer = await ask(file, signal);
        if ('error' in answer) {
          return answer.error;
        }
        if (!signal.aborted) {
          await keeper.keep(file, answer.bytes);
        }
        return 'kept';
      });
    } catch {
      return 'not_saved'; // Or this device left while it waited its turn.
    }
  }

  async function start(file: PhotoFile, from: PhotoSource) {
    const key = keyOf(file);
    const { signal } = stay;
    running.add(key);
    const outcome = await get(file, from, signal);
    if (signal.aborted) {
      return;
    }
    running.delete(key);
    if (outcome === 'kept') {
      failed.delete(key);
      if (!isPaused()) {
        pause = undefined; // The next failure counts as the first one.
      }
      onKept(file);
    } else {
      noteTrouble(key, outcome);
    }
    look();
    onChange();
  }

  /** Comes back when the first of the waits is over. */
  function comeBack(files: readonly PhotoFile[], time: number) {
    const waits = isPaused(time) ? [pause] : files.map((file) => failed.get(keyOf(file)));
    const untils = waits.flatMap((wait) => (wait && !isOver(wait, time) ? [wait.until] : []));
    if (untils.length > 0 && !isOut) {
      cancelTimer = setTimer(
        () => {
          look();
          onChange();
        },
        Math.min(...untils) - time,
      );
    }
  }

  /** Starts those that can. Call it when something that `wanted` depends on changed. */
  function look() {
    cancelTimer?.();
    cancelTimer = undefined;
    if (source === undefined) {
      return;
    }
    const time = now();
    const files = [...new Map(wanted().map((file) => [keyOf(file), file])).values()];
    if (!isPaused(time)) {
      const ready = files.filter((file) => {
        const key = keyOf(file);
        return !running.has(key) && !isWaiting(key, time);
      });
      for (const file of ready.slice(0, Math.max(0, AT_ONCE - running.size))) {
        void start(file, source);
      }
    }
    comeBack(files, time);
  }

  return {
    look,
    /** Another space, or none: drops those on their way, and what is known of the one before. */
    changeSpace() {
      stay.abort();
      stay = new AbortController();
      running = new Set();
      failed.clear();
      pause = undefined;
      isOut = false;
      source = undefined;
      look();
    },
    /** Starts, until the function that it returns is called. Those on their way then still end. */
    connect(from: PhotoSource): () => void {
      source = from;
      if (pause?.isOffline) {
        pause = undefined;
      }
      look();
      onChange();
      return () => {
        if (source === from) {
          source = undefined;
          look();
          onChange();
        }
      };
    },
    /** The person wants to see this one: it doesn't wait as long. */
    askAgain(file: PhotoFile) {
      const failure = failed.get(keyOf(file));
      if (failure !== undefined && Math.abs(now() - failure.at) >= ASK_AGAIN_MS) {
        failed.set(keyOf(file), { ...failure, until: 0 });
      }
    },
    /** Whether there is a connection and nothing stops all of them. */
    canStart: () => source !== undefined && !isPaused(),
    /** Whether it is on its way or about to be. */
    isComing(file: PhotoFile): boolean {
      const key = keyOf(file);
      return running.has(key) || (source !== undefined && !isPaused() && !isWaiting(key));
    },
  };
}

export type Downloads = ReturnType<typeof createDownloads>;
