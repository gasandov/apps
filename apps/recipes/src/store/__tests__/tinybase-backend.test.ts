import { createAppStore } from '../create-store';
import { createTinyBaseBackend } from '../tinybase-backend';

/** A backend over a persister that reports `error` on each call, as TinyBase does. */
function backendWith({
  error,
  hadData = false,
  skips = false,
}: Readonly<{ error?: Error; hadData?: boolean; skips?: boolean }>) {
  let saves = 0;
  return createTinyBaseBackend({
    hasSavedData: () => hadData,
    createPersister: (_store, onError) => {
      const run = async () => {
        if (error !== undefined) {
          onError(error);
        }
      };
      return {
        load: run,
        save: () => {
          saves += skips ? 0 : 1;
          return run();
        },
        getStats: () => ({ saves }),
        destroy: async () => undefined,
      };
    },
  })(createAppStore(), (merge) => merge());
}

describe('createTinyBaseBackend', () => {
  const error = new Error('disk');

  it('rejects a failed load only if something was saved before', async () => {
    await expect(backendWith({ error }).load()).resolves.toBeUndefined();
    await expect(backendWith({ error, hadData: true }).load()).rejects.toBe(error);
    await expect(backendWith({ hadData: true }).load()).resolves.toBeUndefined();
  });

  it('rejects a save that failed or was skipped, though TinyBase does not', async () => {
    await expect(backendWith({}).save()).resolves.toBeUndefined();
    await expect(backendWith({ error }).save()).rejects.toBe(error);
    await expect(backendWith({ skips: true }).save()).rejects.toThrow('skipped');
  });
});
