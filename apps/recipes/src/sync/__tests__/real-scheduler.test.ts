import { createMergeableStore, type MergeableStore } from 'tinybase';

import { type AppStore, createAppStore } from '@/store/create-store';
import { checkDeletions } from '@/store/deletion-rule';
import { createDeletionKeeper } from '@/store/keep-deletions';
import { addRecipe, deleteRecipe, getRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { createFirstRelay } from '@/store/relay';
import { addSampleRecipes } from '@/store/sample-recipes';
import { closeConnections, connect, hashOf, waitUntil } from '@/store/__tests__/connection-helpers';
import { orphansIn, pastaInput, SAMPLE_IDS } from '@/store/__tests__/helpers';

import { createSyncChannel } from '../channel';
import { createSyncScheduler, type SyncProgress } from '../scheduler';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

/** The scheduler with TinyBase's own synchronizer, through messages as text. */

const PART_SIZE = 20_000;
/** The waits are this many times shorter than in the app. */
const SPEED = 50;

const schedulers: { stop: () => void }[] = [];
afterEach(async () => {
  schedulers.splice(0).forEach((scheduler) => scheduler.stop());
  await closeConnections();
});

async function sync(server: MergeableStore, store: AppStore) {
  const relay = createFirstRelay();
  // Larger messages would close it: two parts at once, for example.
  const connection = await connect(server, relay, { limit: PART_SIZE + 5_000 });
  const progress: SyncProgress[] = [];
  const timers = new Set<object>();
  const scheduler = createSyncScheduler({
    store,
    relay,
    channel: createSyncChannel(connection.synchronizer, connection.serverHashes),
    merge: createDeletionKeeper(store).merge,
    now: Date.now,
    serverNow: Date.now,
    saveToDisk: async () => true,
    onFirstSyncDone: () => undefined,
    onRecipesLost: () => undefined,
    onProgress: (next) => progress.push(next),
    setTimer(action, ms) {
      const planned = {};
      timers.add(planned);
      const timer = setTimeout(() => {
        timers.delete(planned);
        action();
      }, ms / SPEED);
      return () => {
        timers.delete(planned);
        clearTimeout(timer);
      };
    },
  });
  scheduler.setPartSize(PART_SIZE);
  schedulers.push(scheduler);
  return { store, relay, connection, progress, isDone: () => timers.size === 0 };
}

it('uploads in parts, restores a sample, and keeps both devices equal and then quiet', async () => {
  const server = createMergeableStore();
  const [a, b] = [createAppStore(), createAppStore()];
  [a, b].forEach((store) => addSampleRecipes(store));
  for (let index = 0; index < 40; index++) {
    addRecipe(a, pastaInput({ title: `Receta ${index}` }));
  }
  deleteRecipe(b, SAMPLE_IDS[0]);

  const one = await sync(server, a);
  await waitUntil(() => server.getRowIds('recipes').length === 43);
  const parts = one.connection.sent.filter((text) => text.length > PART_SIZE / 2);
  expect(parts.length).toBeGreaterThan(2);
  const two = await sync(server, b);
  const devices = [one, two];
  /** Nothing is left that could start anything. It never comes if they go on forever. */
  const quiet = () =>
    waitUntil(() =>
      devices.every(({ connection, progress, isDone }) => {
        const last = progress[progress.length - 1];
        return connection.isQuiet() && isDone() && last?.isWorking === false;
      }),
    );
  await quiet();
  expect(listRecipeIds(b)).toHaveLength(43);
  expect(b.getTables()).toEqual(a.getTables());

  const [first = '', second = '', third = ''] = listRecipeIds(a);
  // Changed and changed back: TinyBase alone would never send the newer time.
  a.setCell('recipes', first, 'title', 'Otra');
  a.setCell('recipes', first, 'title', getRecipe(b, first)?.title ?? '');
  updateRecipe(b, second, pastaInput({ title: 'Editada en b' }));
  deleteRecipe(a, third);
  updateRecipe(b, third, pastaInput({ title: 'Se pierde' }));
  await quiet();
  expect(getRecipe(a, second)?.title).toBe('Editada en b');
  // TinyBase's server doesn't announce what only got a new time: that comes with the next `load`.
  for (const { connection } of devices) {
    await connection.catchUp();
  }
  await quiet();
  for (const { store, relay, connection, progress } of devices) {
    expect(store.getTables()).toEqual(a.getTables());
    expect(store.hasRow('recipes', third)).toBe(false);
    expect(orphansIn(store)).toEqual([]);
    expect(checkDeletions(store).changes).toEqual({});
    expect(checkDeletions(relay).changes).toEqual({});
    expect(hashOf(relay)).toBe(hashOf(server));
    expect(connection.isOpen()).toBe(true);
    expect(progress.filter(({ error }) => error !== undefined)).toEqual([]);
  }
});
