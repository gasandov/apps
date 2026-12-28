import { sampleRecipes } from '@/i18n/sample-recipes';
import { pastaInput, SAMPLE_IDS } from '@/store/__tests__/helpers';
import { timeOf } from '@/store/change-times';
import type { AppStore } from '@/store/create-store';
import { applyStamped, type Stamp } from '@/store/mergeable-stamps';
import { addRecipe, deleteRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { addSampleRecipes } from '@/store/sample-recipes';

import { createFakeApp, createFakeRoom, type FakeApp, type FakeRoom } from './fake-room';

jest.mock('@/lib/chef/device-storage', () => ({ deviceStorage: {} }));
jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** Longer than it takes to give up, and then to connect again and send the rest. */
const SETTLED_MS = 3 * MINUTE;
const TIED_AT = 1_000;

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

let room: FakeRoom;
let apps: FakeApp[];

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 25, 10) });
  room = createFakeRoom();
  apps = [];
});

afterEach(async () => {
  apps.forEach(({ connection }) => connection.stop());
  await pass(MINUTE);
  jest.useRealTimers();
});

function open(options?: Parameters<typeof createFakeApp>[1]): FakeApp {
  const app = createFakeApp(room, options);
  apps.push(app);
  return app;
}

/** Recipes whose cells all have one time, whatever they say: two of these with other texts tie. */
const writeTied =
  (title: string, ids: readonly string[] = ['tied']) =>
  (store: AppStore) => {
    const cell = <Value>(value: Value): Stamp<Value> => [value, timeOf(TIED_AT)];
    const row = { createdAt: cell(1), title: cell(title), updatedAt: cell(1) };
    applyStamped(store, { recipes: Object.fromEntries(ids.map((id) => [id, row])) });
  };
const addNew = (store: AppStore, title: string) => addRecipe(store, pastaInput({ title }));
const titleIn = ({ store }: FakeApp | FakeRoom, id = 'tied') =>
  store.getCell('recipes', id, 'title');
/** How many went both ways so far. */
const messages = () =>
  room.sockets.reduce((sum, { sent, received }) => sum + sent.length + received.length, 0);
/** The connections that said that they had nothing, and so got everything. */
const downloads = () =>
  room.sockets.filter(({ sent }) => sent.some((text) => text.endsWith(',[0,0]]'))).length;

const SYNCED = { status: 'synced', isWorking: false, recipesLeft: 0, hasProblem: false };

it.each([
  ['one cell', ['tied']],
  ['several recipes', ['tied', 'tied-2', 'tied-3']],
])('%s: uploads all the rest, keeps its own text, and goes quiet', async (_name, ids) => {
  const one = open({ fill: writeTied('Una', ids) });
  await pass(MINUTE);
  const two = open({ fill: writeTied('Otra', ids) });
  await pass(MINUTE / 2);
  // While it is still trying, as when the person adds one just after opening the app.
  const early = addNew(two.store, 'Durante');
  await pass(SETTLED_MS);
  const late = addNew(two.store, 'Después');
  const fromOne = addNew(one.store, 'De la primera');
  await pass(5 * SECOND);

  expect(two.connection.getState()).toMatchObject(SYNCED);
  for (const id of [early, late, fromOne]) {
    expect([one, two, room].map(({ store }) => store.hasRow('recipes', id))).toEqual([
      true,
      true,
      true,
    ]);
  }
  ids.forEach((id) => {
    expect([one, two, room].map((side) => titleIn(side, id))).toEqual(['Una', 'Otra', 'Una']);
  });
  expect([one.tickets, two.tickets]).toEqual([1, 2]);

  // Nothing but the pings of both and their answers.
  const before = messages();
  await pass(HOUR);
  expect(messages() - before).toBeLessThanOrEqual(2 * 2 * 121);

  updateRecipe(two.store, 'tied', pastaInput({ title: 'Editada' }));
  await pass(5 * SECOND);
  expect([one, two, room].map((side) => titleIn(side))).toEqual(['Editada', 'Editada', 'Editada']);
});

it('sends the cells that only this device has of a recipe with a tie', async () => {
  open({ fill: writeTied('Una') });
  await pass(MINUTE);
  const two = open({
    fill(store) {
      writeTied('Otra')(store);
      applyStamped(store, { recipes: { tied: { notes: ['Mía', timeOf(TIED_AT)] } } });
    },
  });
  await pass(SETTLED_MS);
  expect(room.store.getCell('recipes', 'tied', 'notes')).toBe('Mía');
  expect(two.connection.getState()).toMatchObject(SYNCED);
});

it('works again after each opening, with one more download each time', async () => {
  open({ fill: writeTied('Una') });
  await pass(MINUTE);
  const two = open({ fill: writeTied('Otra') });
  await pass(SETTLED_MS);
  const before = downloads();
  // In the same opening, a lost connection goes on with the same relay.
  two.socket().drop(1006);
  await pass(SETTLED_MS);
  expect(downloads()).toBe(before);
  for (let opening = 1; opening <= 3; opening++) {
    two.reopen();
    await pass(MINUTE / 2);
    const id = addNew(two.store, `Receta ${opening}`);
    await pass(SETTLED_MS);
    expect(room.store.hasRow('recipes', id)).toBe(true);
    expect(two.connection.getState()).toMatchObject(SYNCED);
    expect(downloads()).toBe(before + opening);
  }
});

it('sends what was added in a short opening at the next one, also before giving up', async () => {
  open({ fill: writeTied('Una') });
  await pass(MINUTE);
  const two = open({ fill: writeTied('Otra') });
  await pass(10 * SECOND);
  const id = addNew(two.store, 'Rápida');
  await pass(10 * SECOND);
  two.reopen();
  await pass(5 * SECOND);
  expect(room.store.hasRow('recipes', id)).toBe(true);
});

it('goes on in the same way when the person asks to try while it waits', async () => {
  open({ fill: writeTied('Una') });
  await pass(MINUTE);
  const two = open({ fill: writeTied('Otra') });
  for (let second = 0; two.connection.getState().status !== 'waiting' && second < 200; second++) {
    await pass(SECOND);
  }
  expect(two.connection.getState()).toMatchObject({ status: 'waiting', reason: 'adjusting' });
  two.connection.retry();
  await pass(5 * SECOND);
  expect(two.connection.getState()).toMatchObject(SYNCED);
});

it('settles when a new room gets both versions at once, and with a third device', async () => {
  const all = ['Una', 'Otra', 'Tercera'].map((title) => open({ fill: writeTied(title) }));
  await pass(SETTLED_MS);
  const ids = all.map(({ store }, index) => addNew(store, `Nueva ${index}`));
  await pass(5 * SECOND);
  all.forEach(({ store, connection }) => {
    expect(connection.getState()).toMatchObject(SYNCED);
    expect(store.getRowIds('recipes')).toEqual(expect.arrayContaining([...ids, 'tied']));
  });
  expect(all.map(({ tickets }) => tickets).sort()).toEqual([1, 2, 2]);
});

it('does not bring back nor delete anything because of it', async () => {
  const one = open({
    fill(store) {
      addSampleRecipes(store);
      writeTied('Una')(store);
    },
  });
  await pass(MINUTE);
  const two = open({
    fill(store) {
      addSampleRecipes(store);
      writeTied('Otra')(store);
      deleteRecipe(store, SAMPLE_IDS[0]);
    },
  });
  const own = addNew(two.store, 'Mía');
  await pass(SETTLED_MS);
  expect(two.joined).toBe(true);
  const left = [...SAMPLE_IDS.slice(1), 'tied', own].sort();
  expect(listRecipeIds(one.store).sort()).toEqual(left);
  expect(listRecipeIds(two.store).sort()).toEqual(left);
  expect([...one.lost, ...two.lost]).toEqual([]);
});

describe('without a tie', () => {
  /** Makes the room say the wrong hashes, as if it could not keep something. */
  function lie(): { isLying: boolean } {
    const honest = room.store;
    const lying = { isLying: true };
    room.store = {
      ...honest,
      getMergeableContentHashes: () =>
        lying.isLying ? [1, 2] : honest.getMergeableContentHashes(),
    };
    return lying;
  }

  it('does nothing while another device never stops writing', async () => {
    const one = open({ fill: (store) => void addNew(store, 'Primera') });
    await pass(MINUTE);
    const [id = ''] = listRecipeIds(one.store);
    const two = open({ fill: (store) => void addNew(store, 'De la segunda') });
    for (let count = 0; count < 600; count++) {
      updateRecipe(one.store, id, pastaInput({ title: `Edición ${count}` }));
      await pass(300);
    }
    await pass(10 * SECOND);
    expect(two.tickets).toBe(1);
    expect(two.store.getTables()).toEqual(one.store.getTables());
  });

  it('loses nothing if the room only answered wrong for a while', async () => {
    open({ fill: (store) => void addNew(store, 'Primera') });
    await pass(MINUTE);
    const wrong = lie();
    const two = open({ fill: (store) => void addNew(store, 'De la segunda') });
    await pass(30 * SECOND);
    addNew(two.store, 'Durante');
    await pass(MINUTE);
    wrong.isLying = false;
    await pass(SETTLED_MS);
    expect(room.store.getRowIds('recipes')).toHaveLength(3);
    expect(two.store.getRowIds('recipes')).toHaveLength(3);
    expect(two.connection.getState()).toMatchObject(SYNCED);
  });

  it('downloads once a day if it never ends, tries less and less, and still uploads', async () => {
    open({ fill: (store) => void addNew(store, 'Primera') });
    await pass(MINUTE);
    apps[0]?.connection.stop();
    lie();
    const two = open();
    const before = downloads();
    await pass(HOUR);
    const id = addNew(two.store, 'Nueva');
    const sent = messages();
    await pass(HOUR);
    expect(room.store.hasRow('recipes', id)).toBe(true);
    expect(messages() - sent).toBeLessThan(500);
    await pass(21 * HOUR);
    expect(downloads() - before).toBeLessThanOrEqual(2); // The first time it really had nothing.
    expect(two.tickets).toBeLessThan(60);
  });
});

it('gives a sample that a newer app corrected no tie at all', async () => {
  const one = open({ fill: addSampleRecipes });
  await pass(MINUTE);
  const corrected = sampleRecipes.map((sample) => ({ ...sample, title: `${sample.title} bien` }));
  const two = open({ fill: (store) => void addSampleRecipes(store, corrected) });
  await pass(10 * SECOND);
  expect(two.store.getTables()).toEqual(one.store.getTables());
  expect([one.tickets, two.tickets]).toEqual([1, 1]);
  expect(two.connection.getState()).toMatchObject(SYNCED);
});
