import type { Bucket } from './bucket';

/** Test only: an R2 bucket in memory, for what doesn't need Cloudflare's runtime. */
export function createTestBucket(beforeDelete: () => Promise<void> = async () => {}) {
  const files = new Set<string>();
  const bucket: Bucket = {
    head: async (key) => (files.has(key) ? {} : null),
    get: async () => null,
    async put(key, value) {
      if (value instanceof ReadableStream) await new Response(value).arrayBuffer();
      files.add(key);
    },
    async delete(keys) {
      if (keys.length > 1_000) throw new Error('Too many keys');
      await beforeDelete();
      keys.forEach((key) => files.delete(key));
    },
  };
  return { bucket, files };
}
