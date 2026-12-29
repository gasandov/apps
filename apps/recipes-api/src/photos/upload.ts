import type { Bucket, PhotoFiles } from './bucket';
import { MAX_PHOTO, MAX_THUMBNAIL } from './limits';

/** Of Cloudflare's runtime: fails if it gets more or fewer bytes than it was told. */
declare class FixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(bytes: number);
}

/** How every JPEG starts. The app makes nothing else. */
const JPEG = [0xff, 0xd8, 0xff];

export interface UploadSizes {
  readonly thumbnail: number;
  readonly photo: number;
}

const wholeNumber = (text: string | undefined) =>
  text !== undefined && /^\d{1,9}$/.test(text) ? Number(text) : undefined;

/** The sizes of the two files of an upload, from its `Content-Length` and how much is thumbnail. */
export function readSizes(
  contentLength: string | undefined,
  thumbnailBytes: string | undefined,
): UploadSizes | { readonly error: 'length_required' | 'invalid_thumbnail' | 'photo_too_large' } {
  const total = wholeNumber(contentLength);
  if (total === undefined) return { error: 'length_required' };
  const thumbnail = wholeNumber(thumbnailBytes);
  if (thumbnail === undefined || thumbnail >= total) return { error: 'invalid_thumbnail' };
  const photo = total - thumbnail;
  if (thumbnail > MAX_THUMBNAIL || photo > MAX_PHOTO) return { error: 'photo_too_large' };
  return { thumbnail, photo };
}

export interface UploadStart {
  readonly thumbnail: Uint8Array;
  /** The first bytes of the photo. */
  readonly photoStart: Uint8Array;
}

const isJpeg = (bytes: Uint8Array) => JPEG.every((byte, index) => bytes[index] === byte);

function join(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const all = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.length;
  }
  return all;
}

/**
 * Reads the thumbnail and the first bytes of the photo, and leaves the rest in `body`. Undefined if
 * they are not both JPEG, whatever the request says that they are, or if the body ends before.
 */
export async function readStart(
  body: ReadableStream<Uint8Array>,
  thumbnailBytes: number,
  signal: AbortSignal,
): Promise<UploadStart | undefined> {
  const reader = body.getReader();
  const stop = () => void reader.cancel().catch(() => {});
  signal.addEventListener('abort', stop);
  try {
    const chunks: Uint8Array[] = [];
    let length = 0;
    while (length < thumbnailBytes + JPEG.length) {
      const { done, value } = await reader.read();
      if (done) return undefined;
      chunks.push(value);
      length += value.length;
    }
    const start = join(chunks, length);
    const thumbnail = start.subarray(0, thumbnailBytes);
    const photoStart = start.subarray(thumbnailBytes);
    return isJpeg(thumbnail) && isJpeg(photoStart) ? { thumbnail, photoStart } : undefined;
  } finally {
    signal.removeEventListener('abort', stop);
    reader.releaseLock();
  }
}

/**
 * Reads what is left of a body that isn't wanted. Without it the connection is closed while the device
 * still sends, and with a large photo it loses the reason of the refusal, or the whole answer. Never rejects.
 */
export async function skipRest(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<void> {
  await body.pipeTo(new WritableStream(), { signal }).catch(() => {});
}

/**
 * Stores both files, the photo as it arrives: the runtime moves it without spending our CPU time.
 * Rejects if the upload stops halfway or `signal` says so. Then R2 has no part of the photo.
 */
export async function storeFiles(
  bucket: Pick<Bucket, 'put'>,
  files: PhotoFiles,
  { thumbnail, photoStart }: UploadStart,
  rest: ReadableStream<Uint8Array>,
  photoBytes: number,
  signal: AbortSignal,
): Promise<void> {
  await bucket.put(files.thumbnail, thumbnail);
  const { readable, writable } = new FixedLengthStream(photoBytes);
  const send = async () => {
    const writer = writable.getWriter();
    const started = writer.write(photoStart);
    writer.releaseLock();
    await Promise.all([started, rest.pipeTo(writable, { signal })]);
  };
  await Promise.all([bucket.put(files.photo, readable), send()]);
}
