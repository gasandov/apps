import { createMergeableStore } from 'tinybase';

import { type AppStore, createAppStore } from '../create-store';
import { finishFirstDownload } from '../first-sync';
import { mergeContent, exportContent } from '../mergeable-content';
import { addRecipe, deleteRecipe, getRecipe, listRecipeIds, updateRecipe } from '../recipes';
import { createFirstRelay, createRelay, type Relay } from '../relay';
import { addSampleRecipes } from '../sample-recipes';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { copyPartToRelay } from '../upload-parts';
import {
  closeConnections,
  connect,
  type Connection,
  hashOf,
  waitUntil,
} from './connection-helpers';
import { pastaInput, SAMPLE_IDS } from './helpers';
import { deps, expectEqualContent, finishDeletions } from './sync-helpers';

/**
 * The copy with TinyBase's own synchronizer, through messages as text, as over
 * a WebSocket. The real room comes with task S4.7.
 */

const DAY = 24 * 3600 * 1000;

afterEach(closeConnections);

/** Sends everything in parts, waiting for the server after each. False if it was cut off. */
async function uploadInParts(
  store: AppStore,
  relay: Relay,
  connection: Connection,
  size: number,
): Promise<boolean> {
  for (let done = false; !done;) {
    ({ done } = copyPartToRelay(store, relay, { size }));
    await connection.save();
    await connection.catchUp();
    if (!connection.isOpen()) {
      return false;
    }
  }
  return true;
}

/** A small copy of the scheduler of task S4.5: an exchange after each change, told by the hashes. */
function exchangeOnChange(store: AppStore, relay: Relay) {
  let exchanges = 0;
  let seen = '';
  let isPlanned = false;
  const hashes = () => `${hashOf(store)} ${hashOf(relay)}`;
  const plan = () => {
    if (!isPlanned && hashes() !== seen) {
      isPlanned = true;
      setTimeout(exchange, 5);
    }
  };
  function exchange() {
    exchanges++;
    copyToRelay(store, relay);
    finishDeletions(relay);
    copyFromRelay(relay, store);
    finishDeletions(store);
    seen = hashes();
    isPlanned = false;
  }
  store.addDidFinishTransactionListener(plan);
  relay.addDidFinishTransactionListener(plan);
  plan();
  return { count: () => exchanges, isPlanned: () => isPlanned };
}

const newServer = () => createMergeableStore();

function storeWithRecipes(count: number): AppStore {
  const store = createAppStore();
  const steps = Array.from({ length: 6 }, (_step, index) => `${index} Pica la cebolla y dórala.`);
  for (let index = 0; index < count; index++) {
    addRecipe(store, pastaInput({ title: `Receta ${index}`, steps }), deps);
  }
  return store;
}

it('uploads in parts, goes on after the room refuses one, and another device gets it all', async () => {
  const [server, store] = [newServer(), storeWithRecipes(40)];
  const limit = 25_000;

  let relay = createRelay();
  let connection = await connect(server, relay, { limit });
  expect(await uploadInParts(store, relay, connection, 20_000)).toBe(true);
  const largest = Math.max(...connection.sent.map((text) => text.length));
  expect(largest).toBeGreaterThan(10_000);
  expect(largest).toBeLessThanOrEqual(20_000);
  await connection.close();

  // As many again, now with parts that are too large at first.
  await mergeContent(store, exportContent(storeWithRecipes(40)).text);
  relay = createRelay();
  connection = await connect(server, relay, { limit, answerLimit: 0.3 });
  await connection.catchUp();
  expect(await uploadInParts(store, relay, connection, 40_000)).toBe(false);
  await connection.close();
  relay = createRelay();
  connection = await connect(server, relay, { limit });
  await connection.catchUp();
  expect(await uploadInParts(store, relay, connection, 20_000)).toBe(true);
  expectEqualContent(relay, server);

  const other = createAppStore();
  const otherRelay = createRelay();
  await connect(server, otherRelay);
  await waitUntil(() => hashOf(otherRelay) === hashOf(server));
  copyFromRelay(otherRelay, other);
  expect(listRecipeIds(other)).toHaveLength(80);
  expect(other.getTables()).toEqual(store.getTables());
});

it('goes quiet with a change from the future, which arrives once its time comes', async () => {
  const realNow = Date.now;
  let ahead = 0;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => realNow() + ahead);
  try {
    const [server, a, b] = [newServer(), createAppStore(), createAppStore()];
    const fast = createAppStore('fast', () => realNow() + DAY);
    const future = addRecipe(fast, pastaInput({ title: 'Del futuro' }), deps);
    await mergeContent(a, exportContent(fast).text);
    const [relayA, relayB] = [createRelay(), createRelay()];
    const connections = [await connect(server, relayA), await connect(server, relayB)];
    const exchanges = [exchangeOnChange(a, relayA), exchangeOnChange(b, relayB)];
    /** Nothing is left that could start anything. It never comes if they go on forever. */
    const isQuiet = () =>
      connections.every((connection) => connection.isQuiet()) &&
      !exchanges.some(({ isPlanned }) => isPlanned());

    const now = addRecipe(a, pastaInput({ title: 'De ahora' }), deps);
    await waitUntil(isQuiet);
    expect(getRecipe(b, now)?.title).toBe('De ahora');
    expect(b.hasRow('recipes', future)).toBe(false);
    exchanges.forEach(({ count }) => expect(count()).toBeLessThan(6));

    const { heldUntil = 0 } = copyToRelay(a, relayA);
    expect(heldUntil).toBeGreaterThan(Date.now() + DAY / 2);
    ahead = DAY;
    expect(copyToRelay(a, relayA)).toEqual({ heldUntil: undefined });
    await waitUntil(isQuiet);
    expect(getRecipe(b, future)?.title).toBe('Del futuro');
    expectEqualContent(relayA, relayB, server);
  } finally {
    clock.mockRestore();
  }
});

it('goes quiet when the clock of the device is behind the others', async () => {
  const realNow = Date.now;
  const server = createMergeableStore(undefined, realNow);
  let behind = 8 * 60_000;
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => realNow() - behind);
  try {
    const [store, relay] = [createAppStore(), createRelay()];
    const id = addRecipe(store, pastaInput(), deps);
    copyToRelay(store, relay);
    const connection = await connect(server, relay);
    await waitUntil(() => hashOf(relay) === hashOf(server));
    server.setCell('recipes', id, 'title', 'Nuevo');
    await waitUntil(() => hashOf(relay) === hashOf(server));
    await waitUntil(connection.isQuiet); // It never comes if they go on forever.
    expect(copyFromRelay(relay, store).heldUntil).toBeGreaterThan(Date.now());
    expect(getRecipe(store, id)?.title).not.toBe('Nuevo');
    behind = 0;
    copyFromRelay(relay, store);
    expect(getRecipe(store, id)?.title).toBe('Nuevo');
  } finally {
    clock.mockRestore();
  }
});

it('lets nothing out if the first download is cut short, and then restores the sample', async () => {
  const [PASTA] = SAMPLE_IDS;
  const [server, old, fresh] = [newServer(), createAppStore(), createAppStore()];
  [old, fresh].forEach((store) => addSampleRecipes(store));
  updateRecipe(old, PASTA, pastaInput({ title: 'Mi pasta' }), deps);
  const oldRelay = createRelay();
  copyToRelay(old, oldRelay);
  await connect(server, oldRelay);
  await waitUntil(() => hashOf(oldRelay) === hashOf(server));
  deleteRecipe(fresh, PASTA);

  // TinyBase doesn't fail: starting to sync ends as usual.
  let relay = createFirstRelay();
  const lost = await connect(server, relay, { loseAfter: 3, answerLimit: 0.3 });
  expect(lost.serverHashes()).toBeDefined();
  expect(await finishFirstDownload(fresh, relay, lost.serverHashes() ?? [0, 0])).toBe(false);
  expect(() => copyPartToRelay(fresh, relay)).toThrow();
  await lost.close();

  relay = createFirstRelay();
  const connection = await connect(server, relay);
  // Another device changes something just after the download: TinyBase brings it, but
  // the server's hashes known here are the old ones until someone asks again.
  await connection.catchUp();
  updateRecipe(old, SAMPLE_IDS[1], pastaInput({ title: 'Mi arroz' }), deps);
  copyToRelay(old, oldRelay);
  await waitUntil(() => relay.getCell('recipes', SAMPLE_IDS[1], 'title') === 'Mi arroz');
  expect(await finishFirstDownload(fresh, relay, connection.serverHashes() ?? [0, 0])).toBe(false);
  await connection.catchUp();
  expect(await finishFirstDownload(fresh, relay, connection.serverHashes() ?? [0, 0])).toBe(true);
  expect(await uploadInParts(fresh, relay, connection, 2_000)).toBe(true);
  // TinyBase's server doesn't pass on what only got a new time, so the old device
  // gets that the next time it connects. Until then it shows the same.
  const nextRelay = createRelay();
  copyToRelay(old, nextRelay);
  await connect(server, nextRelay);
  await waitUntil(() => hashOf(nextRelay) === hashOf(server));
  for (const [from, to] of [
    [oldRelay, old],
    [nextRelay, old],
    [relay, fresh],
  ] as const) {
    copyFromRelay(from, to);
    finishDeletions(to);
    expect(getRecipe(to, PASTA)?.title).toBe('Mi pasta');
  }
  for (const store of [old, fresh]) {
    expect(getRecipe(store, PASTA)?.title).toBe('Mi pasta');
    expect(listRecipeIds(store)).toHaveLength(3);
  }
});
