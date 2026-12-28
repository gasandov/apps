import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const phone = fileURLToPath(new URL('./app-tests/phone.ts', import.meta.url));

export default defineConfig({
  test: {
    setupFiles: ['./vitest.setup.ts'],
    // The tests that run the room in Cloudflare's local runtime use wrangler, without the secrets that
    // this computer may have in `.env`.
    env: { WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: 'false' },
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
    server: { deps: { inline: ['tinybase'] } },
  },
});
