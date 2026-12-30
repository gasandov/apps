import { isRecord } from '@apps/shared';

import { ERROR_BODY_MS } from '../api-call';
import { jpegSize } from '../backup/jpeg';
import type { PhotoSize } from '../photo-files';
import { withTimeLimit } from '../time-limit';

/** One of the two files of a photo in the cloud. */
export type PhotoFile = Readonly<{ photoId: string; size: PhotoSize }>;

/** Why a photo didn't come. */
export type PhotoErrorKind =
  /** Not there yet, or not any more. A device that has it may upload it again. */
  | 'not_there'
  /** It came whole and can't be shown. It will be the same next time. */
  | 'not_a_photo'
  /** It began and didn't end, or took too long. The server counted it all the same. */
  | 'cut'
  /** No more today (UTC), for this space or for everyone. */
  | 'daily_limit'
  /** This device is no longer in the space. */
  | 'revoked'
  /** An API from before the photos. */
  | 'old_server'
  | 'offline'
  | 'unavailable';

export type PhotoAnswer =
  Readonly<{ bytes: Uint8Array<ArrayBuffer> }> | Readonly<{ error: PhotoErrorKind }>;

/** For a phone at some 10 KB/s that gets several at once. */
export const DOWNLOAD_LIMIT_MS: Readonly<Record<PhotoSize, number>> = {
  thumbnail: 2 * 60_000,
  full: 6 * 60_000,
};

/** The status counts too: another server could be in between. */
function errorOf(status: number, error: unknown): PhotoErrorKind {
  if (status === 404) {
    return error === 'photo_not_found' ? 'not_there' : 'old_server';
  }
  if (status === 401 && error === 'invalid_token') {
    return 'revoked';
  }
  const isLimit = error === 'daily_limit' || error === 'shared_daily_limit';
  return status === 429 && isLimit ? 'daily_limit' : 'unavailable';
}

async function readError(res: Response): Promise<unknown> {
  const body: unknown = await withTimeLimit(ERROR_BODY_MS, () => res.json()).catch(() => undefined);
  return isRecord(body) ? body.error : undefined;
}

/** What became of an upload. */
export type UploadAnswer =
  | 'stored'
  /** No more fit, in the space or in all of them. */
  | 'full'
  /** No more today (UTC), for this space or for everyone. */
  | 'daily_limit'
  /** This device is no longer in the space. */
  | 'revoked'
  /** It doesn't take this photo, and others may go up. */
  | 'refused'
  /** No answer, or one that would be the same for any photo. The same can be sent again. */
  | 'unavailable';

/**
 * By the status, even if the text of the answer didn't come: repeating a limit as if there had been no
 * answer would use up the uploads of the day.
 */
function uploadAnswerOf(status: number): UploadAnswer {
  switch (status) {
    case 204:
      return 'stored';
    case 401:
      return 'revoked';
    case 429:
      return 'daily_limit';
    case 507:
      return 'full';
    case 400:
    case 409:
    case 413:
    case 415:
      return 'refused';
    default:
      // Also a 404 of an older API, or what something in between answers: no photo would go up.
      return 'unavailable';
  }
}

/** The two files of a photo, as bytes: phones can't send a `Blob` of them. */
export type PhotoBytes = Readonly<Record<PhotoSize, Uint8Array<ArrayBuffer>>>;

/** As long as the server waits. */
export const UPLOAD_LIMIT_MS = 10 * 60_000;

/** Whether all of it came. The browser and the phone say so by themselves, but not in every version. */
function isWhole({ headers }: Response, bytes: Uint8Array): boolean {
  const length = headers.get('Content-Length');
  return length === null || headers.has('Content-Encoding') || Number(length) === bytes.length;
}

export type PhotoClient = Readonly<{
  /**
   * Gets a photo of the space of `token`, which goes only in a header: an address ends up in logs
   * and caches. It never rejects, and tells nothing of the error, which could name either.
   */
  download: (token: string, file: PhotoFile, signal: AbortSignal) => Promise<PhotoAnswer>;
  /** Sends a photo. The same id must always be the same picture. It never rejects either. */
  upload: (
    token: string,
    photoId: string,
    files: PhotoBytes,
    signal: AbortSignal,
  ) => Promise<UploadAnswer>;
}>;

/** Runs `action` until it ends, takes too long or `signal` says so. */
function within<Result>(
  ms: number,
  signal: AbortSignal,
  action: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  return withTimeLimit(ms, async (late) => {
    // `AbortSignal.any` isn't on phones.
    const over = new AbortController();
    const stop = () => over.abort();
    [signal, late].forEach((one) => one.addEventListener('abort', stop, { once: true }));
    if (signal.aborted) {
      stop();
    }
    try {
      return await action(over.signal);
    } finally {
      signal.removeEventListener('abort', stop);
    }
  });
}

/** Phones and browsers use the same `fetch`: Expo's own download only says a status in its text. */
export function createPhotoClient({
  baseUrl,
  fetcher = fetch,
}: Readonly<{ baseUrl: string; fetcher?: typeof fetch }>): PhotoClient {
  async function ask(token: string, { photoId, size }: PhotoFile, signal: AbortSignal) {
    let res: Response;
    try {
      res = await fetcher(`${baseUrl}/photos/${photoId}${size === 'full' ? '' : '/thumbnail'}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
    } catch {
      return { error: 'offline' } as const;
    }
    if (!res.ok) {
      return { error: errorOf(res.status, await readError(res)) };
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (!isWhole(res, bytes)) {
      return { error: 'cut' } as const;
    }
    return jpegSize(bytes) === undefined ? ({ error: 'not_a_photo' } as const) : { bytes };
  }

  return {
    async download(token, file, signal) {
      try {
        return await within(DOWNLOAD_LIMIT_MS[file.size], signal, (stop) => ask(token, file, stop));
      } catch {
        return { error: 'cut' };
      }
    },
    async upload(token, photoId, { thumbnail, full }, signal) {
      const body = new Uint8Array(thumbnail.length + full.length);
      body.set(thumbnail);
      body.set(full, thumbnail.length);
      try {
        const { status } = await within(UPLOAD_LIMIT_MS, signal, (stop) =>
          fetcher(`${baseUrl}/photos/${photoId}?thumbnail=${thumbnail.length}`, {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/octet-stream',
            },
            body,
            signal: stop,
          }),
        );
        return uploadAnswerOf(status);
      } catch {
        return 'unavailable';
      }
    },
  };
}
