import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    alias: {
      // Only exists on Cloudflare. TinyBase's server needs it, so Vitest must process TinyBase too.
      'cloudflare:workers': fileURLToPath(
        new URL('./src/sync/test-cloudflare-workers.ts', import.meta.url),
      ),
    },
    server: { deps: { inline: ['tinybase'] } },
  },
});
