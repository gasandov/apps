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

async function readError(res: Response): Promise<PhotoErrorKind> {
  const body: unknown = await withTimeLimit(ERROR_BODY_MS, () => res.json()).catch(() => undefined);
  return errorOf(res.status, isRecord(body) ? body.error : undefined);
}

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
}>;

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
      return { error: await readError(res) };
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
        return await withTimeLimit(DOWNLOAD_LIMIT_MS[file.size], async (late) => {
          // `AbortSignal.any` isn't on phones.
          const over = new AbortController();
          const stop = () => over.abort();
          [signal, late].forEach((one) => one.addEventListener('abort', stop, { once: true }));
          if (signal.aborted) {
            stop();
          }
          try {
            return await ask(token, file, over.signal);
          } finally {
            signal.removeEventListener('abort', stop);
          }
        });
      } catch {
        return { error: 'cut' };
      }
    },
  };
}
