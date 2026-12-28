import { pastaInput } from '@/store/__tests__/helpers';
import { timeOf } from '@/store/change-times';
import { type AppStore, createAppStore } from '@/store/create-store';
import { applyStamped } from '@/store/mergeable-stamps';
import { addRecipe, deleteRecipe, updateRecipe } from '@/store/recipes';

import { createFakeApp, createFakeRoom, type FakeApp, type FakeRoom } from './fake-room';

/** What a device keeps out of a new space (`held-back.ts`) must look like nothing to the connection. */

jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 11, 25, 10);
const SYNCED = {
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
};

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

let room: FakeRoom;
let apps: FakeApp[];

beforeEach(() => {
  jest.useFakeTimers({ now: START - HOUR });
  room = createFakeRoom();
  apps = [];
});

afterEach(async () => {
  apps.forEach(({ connection }) => connection.stop());
  await pass(MINUTE);
  jest.useRealTimers();
});

function open(options: Parameters<typeof createFakeApp>[1]): FakeApp {
  jest.setSystemTime(Math.max(Date.now(), START + SECOND));
  const app = createFakeApp(room, { joined: false, spaceCreatedAt: START, ...options });
  apps.push(app);
  return app;
}

/**
 * What a device has from before the space: recipes, some of them deleted. Make all of them before
 * the first `open`, as time only goes forward.
 */
function contentBefore(more: (store: AppStore) => void = () => undefined) {
  const store = createAppStore();
  const ids = Array.from({ length: 5 }, (_, index) =>
    addRecipe(store, pastaInput({ title: `Receta ${index}` })),
  );
  more(store);
  jest.setSystemTime(Date.now() + MINUTE);
  ids.slice(0, 3).forEach((id) => deleteRecipe(store, id));
  return store.getMergeableContent();
}
const fillWith = (content: ReturnType<typeof contentBefore>) => (store: AppStore) => {
  store.setMergeableContent(content);
};
const inRoom = () => {
  const [tables] = room.store.getMergeableTableDiff({});
  return Object.keys(tables[0].recipes?.[0] ?? {}).length;
};
const messages = () =>
  room.sockets.reduce((sum, { sent, received }) => sum + sent.length + received.length, 0);

it('ends the first sync and goes quiet, also after opening again', async () => {
  const app = open({ fill: fillWith(contentBefore()) });
  const upToDate = jest.fn((isStillUpToDate: () => boolean) => isStillUpToDate());
  await pass(10 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  expect(app.joined).toBe(true);
  expect(inRoom()).toBe(2);

  Object.assign(app.options, { onUpToDate: upToDate });
  app.reopen();
  await pass(10 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  // The 30 days of a deleted recipe only end after this one (D7).
  expect(upToDate).toHaveReturnedWith(true);
  const before = messages();
  await pass(HOUR);
  expect(messages() - before).toBeLessThanOrEqual(2 * 121); // Pings and their answers.
  expect(app.tickets).toBe(2);
  expect(inRoom()).toBe(2);
});

it('sends everything to a server that does not say when the space was created', async () => {
  const app = open({ fill: fillWith(contentBefore()), spaceCreatedAt: undefined });
  await pass(10 * SECOND);
  expect(app.connection.getState()).toEqual(SYNCED);
  expect(inRoom()).toBe(5);
});

// With a relay that is filled before it connects, as a first sync never makes a tie.
it('still holds them back in the relay that starts empty after a tie', async () => {
  const time = timeOf(1_000);
  const [una, otra] = ['Una', 'Otra'].map((title) =>
    contentBefore((store) =>
      applyStamped(store, {
        recipes: { tied: { createdAt: [1, time], title: [title, time], updatedAt: [1, time] } },
      }),
    ),
  );
  open({ joined: true, fill: fillWith(una) });
  await pass(MINUTE);
  const two = open({ joined: true, fill: fillWith(otra) });
  await pass(3 * MINUTE);
  const late = addRecipe(two.store, pastaInput({ title: 'Nueva' }));
  await pass(10 * SECOND);
  expect(two.connection.getState()).toEqual(SYNCED);
  expect(two.tickets).toBe(2);
  expect(room.store.hasRow('recipes', late)).toBe(true);
  expect(inRoom()).toBe(2 + 2 + 1 + 1);
});

it('names a recipe edited on a device that did not know that it was deleted', async () => {
  let id = '';
  let old: ReturnType<typeof contentBefore> | undefined;
  const now = contentBefore((store) => {
    id = addRecipe(store, pastaInput({ title: 'Vieja' }));
    old = store.getMergeableContent();
    deleteRecipe(store, id);
  });
  const one = open({ fill: fillWith(now) });
  await pass(10 * SECOND);
  expect(inRoom()).toBe(2);
  const two = open({
    fill(store) {
      store.setMergeableContent(old ?? now);
      updateRecipe(store, id, pastaInput({ title: 'Editada' }));
    },
  });
  await pass(10 * SECOND);
  expect(two.store.hasRow('recipes', id)).toBe(false);
  expect(two.lost).toEqual([{ id, title: 'Editada' }]);
  expect(one.lost).toEqual([]);
  expect([one, two].map(({ connection }) => connection.getState())).toEqual([SYNCED, SYNCED]);
});
