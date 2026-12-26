import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';
import { createTestHarness } from 'wrangler';

const pathOf = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Test only: the API and the room in Cloudflare's own runtime, run locally. Call it before the
 * file's tests, as it gives them more time.
 */
export function createTestServer(vars: Readonly<Record<string, number>> = {}) {
  // They wait for conditions, which a slow computer takes longer to meet. None needs this long.
  vi.setConfig({ testTimeout: 120_000 });
  const server = createTestHarness({
    workers: [
      {
        // Like wrangler.jsonc, but without Workers AI, which would need an account.
        config: {
          name: 'recipes-api-test',
          main: pathOf('./test-room.ts'),
          compatibility_date: '2026-12-20',
          durable_objects: {
            bindings: [
              { name: 'DEVICE_COUNTER', class_name: 'DeviceCounter' },
              { name: 'SYNC_SPACE', class_name: 'TestRoom' },
            ],
          },
          migrations: [{ tag: 'v1', new_sqlite_classes: ['DeviceCounter', 'TestRoom'] }],
          d1_databases: [
            {
              binding: 'DB',
              database_name: 'test',
              database_id: 'test',
              migrations_dir: pathOf('../../migrations'),
            },
          ],
          vars,
        },
      },
    ],
  });
  const worker = server.getWorker();
  return {
    server,
    worker,
    /** Returns the address, once the tables exist. */
    async start(): Promise<URL> {
      const { url } = await server.listen();
      await worker.applyD1Migrations('DB');
      return url;
    },
  };
}
