import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const phone = fileURLToPath(new URL('./app-tests/phone.ts', import.meta.url));

export default defineConfig({
  test: {
    // The tests that run the room in Cloudflare's local runtime use wrangler.
    env: { WRANGLER_SEND_METRICS: 'false' },
    alias: {
      // The app's own code, only for `app-tests/`, without what needs a phone or a browser.
      '@/lib/uuid': phone,
      '@/lib/chef/device-storage': phone,
      'react-native': phone,
      '@': fileURLToPath(new URL('../recipes/src', import.meta.url)),
      // Only exists on Cloudflare. TinyBase's server needs it, so Vitest must process TinyBase too.
      'cloudflare:workers': fileURLToPath(
        new URL('./src/sync/test-cloudflare-workers.ts', import.meta.url),
      ),
    },
    // The tests in Cloudflare's local runtime wait for conditions, which a slow computer takes longer
    // to meet. None of them needs this long.
    testTimeout: 120_000,
    server: { deps: { inline: ['tinybase'] } },
  },
});
