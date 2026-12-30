import type { AppStore } from '@/store/create-store';
import { photoSent, photosToSend, type PhotoToSend } from '@/store/recipe-photos';
import { type SetTimer, setRealTimer } from '@/sync/waits';

import type { PhotoBytes, UploadAnswer } from './client';
import { DAY, HOUR, MINUTE, untilNextDay } from './waits';

/** After each failure in a row; the last one from then on. Each try may count as one of the day. */
const RETRIES = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 6 * HOUR] as const;
/** So many refused in a row, and the trouble may not be in the photos. */
const REFUSED_IN_A_ROW = 3;
const waitAfter = (failures: number): number =>
  RETRIES[Math.min(failures, RETRIES.length) - 1] ?? DAY;
/** How often it looks again whether a photo fits, which goes through the whole space. */
const PHOTOS_PER_WEIGHING = 10;

/** Where the photos of this device go while it is up to date with its space. */
export type UploadTarget = Readonly<{
  spaceId: string;
  /** Never rejects. */
  send: (photoId: string, files: PhotoBytes, signal: AbortSignal) => Promise<UploadAnswer>;
  /** The server's clock (ms). */
  serverNow: () => number | undefined;
  /** Whether the row of one more photo fits among the recipes. It takes a while. */
  hasRoom: () => boolean;
}>;

export type UploadsOptions = Readonly<{
  store: AppStore;
  /** The two files of a photo of this device, or undefined if they aren't here. */
  read: (photoUri: string) => Promise<PhotoBytes | undefined>;
  /** Runs `action` once no other tab is doing the same with that photo. */
  inTurn: <Result>(
    photoId: string,
    signal: AbortSignal,
    action: () => Promise<Result>,
  ) => Promise<Result>;
  /** After a change of what `isFull` or `isLost` say. */
  onChange: () => void;
  /** Only tests change them. */
  now?: () => number;
  setTimer?: SetTimer;
  random?: () => number;
}>;

/** `gone`: another tab sent it, or its recipe is no longer there. */
type Outcome = UploadAnswer | 'gone' | 'no_file';

/**
 * Sends the photos that only this device has, one at a time, and tells the others of each one once the
 * server has it. Only while there is a target, which is while all recipes are synced: so they always
 * go first. It deletes nothing, and never changes what this device shows.
 */
export function createUploads({
  store,
  read,
  inTurn,
  onChange,
  now = Date.now,
  setTimer = setRealTimer,
  random = Math.random,
}: UploadsOptions) {
  let target: UploadTarget | undefined;
  /** Aborted when this device leaves the space. */
  let stay = new AbortController();
  let isSending = false;
  let isOut = false;
  let isFull = false;
  /** Until when nothing is sent (ms), and after how many failures in a row. */
  let pause = { until: 0, failures: 0 };
  /** Those that wait by themselves, by their id. */
  const waiting = new Map<string, number>();
  /** Those whose files aren't here, by their id: there is nothing to send. */
  const lost = new Set<string>();
  /** In a row. Only one that goes up starts again, so each try after that pauses too, and for longer. */
  let refusals = 0;
  /** Those that the server refused, by their id: the others go first. */
  const refused = new Set<string>();
  let sentSinceWeighing = 0;
  let cancelTimer: (() => void) | undefined;

  const toSend = ({ spaceId, serverNow }: UploadTarget): PhotoToSend[] =>
    photosToSend(store, spaceId, serverNow() ?? now());

  function setFull(value: boolean) {
    if (isFull !== value) {
      isFull = value;
      onChange();
    }
  }

  function pauseFor(ms: number, failures = 0) {
    pause = { until: now() + ms, failures };
  }

  function hasRoom({ hasRoom: weigh }: UploadTarget): boolean {
    if (sentSinceWeighing % PHOTOS_PER_WEIGHING === 0 && !weigh()) {
      return false;
    }
    sentSinceWeighing++;
    return true;
  }

  /** Always with the target that it began with, which is that of the token. */
  async function send(photo: PhotoToSend, to: UploadTarget, signal: AbortSignal): Promise<Outcome> {
    const { photoId } = photo;
    return inTurn(photoId, signal, async () => {
      if (!toSend(to).some((other) => other.photoId === photoId)) {
        return 'gone';
      }
      const files = await read(photo.photoUri);
      if (files === undefined) {
        lost.add(photoId);
        onChange();
        return 'no_file';
      }
      const answer = await to.send(photoId, files, signal);
      if (answer === 'stored' && !signal.aborted) {
        photoSent(store, photo, to.spaceId, to.serverNow() ?? now());
      }
      return answer;
    });
  }

  function note(photoId: string, outcome: Outcome) {
    switch (outcome) {
      case 'stored':
        pause = { until: 0, failures: 0 };
        refusals = 0;
        setFull(false);
        return;
      case 'gone':
        return;
      case 'revoked':
        isOut = true;
        return;
      case 'daily_limit':
        pauseFor(untilNextDay(target?.serverNow() ?? now(), random()));
        return;
      case 'full':
        pauseFor(DAY);
        setFull(true);
        return;
      case 'refused':
        waiting.set(photoId, now() + DAY);
        refused.add(photoId);
        if (++refusals >= REFUSED_IN_A_ROW) {
          pauseFor(waitAfter(refusals - REFUSED_IN_A_ROW + 1));
        }
        return;
      case 'no_file':
        waiting.set(photoId, now() + DAY);
        return;
      case 'unavailable': {
        const failures = pause.failures + 1;
        pauseFor(waitAfter(failures), failures);
        // Another one goes first next time, in case the trouble is this one.
        waiting.set(photoId, pause.until + MINUTE);
      }
    }
  }

  async function start(photo: PhotoToSend, to: UploadTarget) {
    const { signal } = stay;
    isSending = true;
    // It could not be read, or this device left while it waited its turn.
    const outcome = await send(photo, to, signal).catch((): Outcome => 'no_file');
    if (signal.aborted) {
      return;
    }
    isSending = false;
    note(photo.photoId, outcome);
    look();
  }

  function comeBackAt(time: number) {
    cancelTimer = setTimer(look, Math.max(0, time - now()));
  }

  /** Sends the next one, if it can. Call it when the photos of this device changed. */
  function look() {
    cancelTimer?.();
    cancelTimer = undefined;
    if (target === undefined || isSending || isOut) {
      return;
    }
    const photos = toSend(target);
    if (photos.length === 0) {
      setFull(false);
      return;
    }
    const time = now();
    if (pause.until > time) {
      comeBackAt(pause.until);
      return;
    }
    const due = photos.filter(({ photoId }) => (waiting.get(photoId) ?? 0) <= time);
    const next = due.find(({ photoId }) => !refused.has(photoId)) ?? due[0];
    if (next === undefined) {
      comeBackAt(Math.min(...photos.map(({ photoId }) => waiting.get(photoId) ?? time)));
    } else if (hasRoom(target)) {
      void start(next, target);
    } else {
      note(next.photoId, 'full');
      look();
    }
  }

  return {
    look,
    /** Whether the photos of this device stay here because no more fit. */
    isFull: () => isFull,
    /** Whether it found that the files of a photo aren't on this device. */
    isLost: (photoId: string) => lost.has(photoId),
    /** Starts, until the function that it returns is called. One on its way then still ends. */
    connect(to: UploadTarget): () => void {
      target = to;
      look();
      return () => {
        if (target === to) {
          target = undefined;
          look();
        }
      };
    },
    /** This device left the space, or changed to another one. */
    leave() {
      stay.abort();
      stay = new AbortController();
      [target, isSending, isOut] = [undefined, false, false];
      pause = { until: 0, failures: 0 };
      sentSinceWeighing = 0;
      refusals = 0;
      refused.clear();
      lost.clear();
      waiting.clear();
      setFull(false);
      look();
    },
  };
}
