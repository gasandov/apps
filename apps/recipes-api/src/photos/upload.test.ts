import { afterEach, expect, it, vi } from 'vitest';
import type { Bucket } from './bucket';
import { readStart, storeFiles } from './upload';

/** A device that stops sending but never hangs up. The rest is in photos.test.ts. */

afterEach(() => void vi.unstubAllGlobals());

const JPEG = [0xff, 0xd8, 0xff];

function stalledBody(...chunks: number[][]) {
  return new ReadableStream<Uint8Array>({
    start: (controller) => chunks.forEach((chunk) => controller.enqueue(Uint8Array.from(chunk))),
  });
}

it('puts together a start that comes in pieces', async () => {
  const body = stalledBody([0xff], [0xd8, 0xff, 1, 0xff], [0xd8], [0xff, 2]);
  expect(await readStart(body, 4, new AbortController().signal)).toEqual({
    thumbnail: Uint8Array.from([...JPEG, 1]),
    photoStart: Uint8Array.from([...JPEG, 2]),
  });
  expect(body.locked).toBe(false);
});

it('waits for the start only for as long as it is told', async () => {
  const stop = new AbortController();
  const reading = readStart(stalledBody(JPEG), 4, stop.signal);
  stop.abort();
  expect(await reading).toBeUndefined();
});

it('waits for the rest only for as long as it is told', async () => {
  // It only exists on Cloudflare, and here nothing gets as far as its length.
  vi.stubGlobal(
    'FixedLengthStream',
    class extends TransformStream {
      constructor() {
        super();
      }
    },
  );
  const stop = new AbortController();
  const bucket: Pick<Bucket, 'put'> = {
    put: async (_key, value) => {
      if (value instanceof ReadableStream) await new Response(value).arrayBuffer();
    },
  };
  const start = { thumbnail: Uint8Array.from(JPEG), photoStart: Uint8Array.from(JPEG) };
  const files = { photo: 'photo', thumbnail: 'thumbnail' };
  const storing = storeFiles(bucket, files, start, stalledBody([1]), 9, stop.signal);
  stop.abort(new Error('Too slow'));
  await expect(storing).rejects.toThrow('Too slow');
});
