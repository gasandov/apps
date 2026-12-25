import { countNested, SYNC_MESSAGE_LIMITS, SYNC_PING } from '@apps/shared';
import { createMergeableStore, type MergeableStore } from 'tinybase';
import { createCustomSynchronizer } from 'tinybase/synchronizers';

import { type AppStore, createAppStore } from '../create-store';
import { type ContentHashes, finishFirstDownload, readServerHashes } from '../first-sync';
import { mergeContent, exportContent } from '../mergeable-content';
import { addRecipe, deleteRecipe, getRecipe, listRecipeIds, updateRecipe } from '../recipes';
import { createFirstRelay, createRelay, type Relay } from '../relay';
import { addSampleRecipes } from '../sample-recipes';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { copyPartToRelay } from '../upload-parts';
import { pastaInput, SAMPLE_IDS } from './helpers';
import { deps, expectEqualContent, finishDeletions } from './sync-helpers';

/**
 * The copy with TinyBase's own synchronizer, through messages as text, as over
 * a WebSocket. The real room comes with task S4.7.
 */

type Receive = Parameters<Parameters<typeof createCustomSynchronizer>[2]>[0];
type Message = Parameters<Receive>;

/** What TinyBase's WebSocket client writes for a deleted value. */
const DELETED = '\uFFFC';
const toText = (message: Message) =>
  JSON.stringify(message, (_key, value: unknown) => (value === undefined ? DELETED : value));

function restoreDeleted(value: unknown): unknown {
  if (value === DELETED) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map(restoreDeleted);
  }
  return typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value).map(([id, child]) => [id, restoreDeleted(child)]))
    : value;
}

type Connection = Readonly<{
  sent: string[];
  isOpen: () => boolean;
  /** The last content hashes that the server sent. */
  serverHashes: () => ContentHashes | undefined;
  /** Offers the server what TinyBase didn't send by itself: what only got a new time. */
  save: () => Promise<void>;
  /** Asks the server for what is new and its hashes, until they are those of the relay. */
  catchUp: () => Promise<void>;
  close: () => Promise<void>;
}>;

const open = new Set<Connection>();
afterEach(async () => {
  await Promise.all([...open].map((connection) => connection.close()));
});

/** Connects a relay to the server's store. A message larger than `limit` closes it, as in the room. */
async function connect(
  server: MergeableStore,
  relay: Relay,
  {
    limit = SYNC_MESSAGE_LIMITS.characters,
    loseAfter = Infinity,
  }: Readonly<{ limit?: number; loseAfter?: number }> = {},
): Promise<Connection> {
  let isOpen = true;
  let received = 0;
  let serverHashes: ContentHashes | undefined;
  const sent: string[] = [];
  const receivers: { client?: Receive; server?: Receive } = {};

  function deliver(to: 'client' | 'server', text: string) {
    setTimeout(() => {
      if (!isOpen) {
        return;
      }
      if (to === 'server') {
        const nested = (limit * SYNC_MESSAGE_LIMITS.nested) / SYNC_MESSAGE_LIMITS.characters;
        if (text.length > limit || countNested(text) > nested) {
          isOpen = false;
          return;
        }
      } else if (++received > loseAfter) {
        isOpen = false;
        return;
      }
      // Our own text a moment ago, with nothing but its deleted values changed.
      const message = restoreDeleted(JSON.parse(text)) as Message;
      receivers[to]?.(...message);
    }, 0);
  }

  const onIgnoredError = (error: unknown) => {
    // A closed connection leaves questions without an answer.
    if (isOpen) {
      throw error;
    }
  };
  const serverSide = createCustomSynchronizer(
    server,
    (_to, ...message) => deliver('client', toText(['server', ...message])),
    (receive) => (receivers.server = receive),
    () => undefined,
    0.3,
    undefined,
    undefined,
    onIgnoredError,
  );
  const clientSide = createCustomSynchronizer(
    relay,
    (_to, ...message) => {
      const text = toText(['client', ...message]);
      sent.push(text);
      deliver('server', text);
    },
    (receive) => (receivers.client = receive),
    () => undefined,
    0.3,
    undefined,
    (_from, id, message, body) => {
      serverHashes = readServerHashes(id, message, body) ?? serverHashes;
    },
    onIgnoredError,
  );
  const connection: Connection = {
    sent,
    isOpen: () => isOpen,
    serverHashes: () => serverHashes,
    async save() {
      await waitUntil(() => clientSide.getStatus() === 0);
      await clientSide.save();
    },
    async catchUp() {
      for (let count = 0; isOpen; count++) {
        await waitUntil(() => clientSide.getStatus() === 0);
        await clientSide.load();
        if (serverHashes?.join(':') === hashOf(relay)) {
          return;
        }
        expect(count).toBeLessThan(100);
        await wait(5);
      }
    },
    async close() {
      isOpen = false;
      open.delete(connection);
      // The room may answer a ping before anything else.
      deliver('client', JSON.stringify(['server', ...JSON.parse(SYNC_PING.reply.slice(2))]));
      await Promise.all([clientSide.destroy(), serverSide.destroy()]);
    },
  };
  open.add(connection);
  await Promise.all([clientSide.startSync(), serverSide.startSync()]);
  return connection;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const hashOf = (store: Pick<MergeableStore, 'getMergeableContentHashes'>) =>
  store.getMergeableContentHashes().join(':');

async function waitUntil(isTrue: () => boolean) {
  for (let count = 0; !isTrue(); count++) {
    if (count > 400) {
      throw new Error('Waited too long');
    }
    await wait(5);
  }
}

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
  return () => exchanges;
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
  connection = await connect(server, relay, { limit });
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
  const [server, a, b] = [newServer(), createAppStore(), createAppStore()];
  const fast = createAppStore('fast', () => Date.now() + 5 * 60_000 + 700);
  const future = addRecipe(fast, pastaInput({ title: 'Del futuro' }), deps);
  await mergeContent(a, exportContent(fast).text);
  const [relayA, relayB] = [createRelay(), createRelay()];
  const connection = await connect(server, relayA);
  await connect(server, relayB);
  const exchangesA = exchangeOnChange(a, relayA);
  const exchangesB = exchangeOnChange(b, relayB);
  const now = addRecipe(a, pastaInput({ title: 'De ahora' }), deps);
  await wait(300);
  expect(getRecipe(b, now)?.title).toBe('De ahora');
  expect(b.hasRow('recipes', future)).toBe(false);
  const quiet = [exchangesA(), exchangesB(), connection.sent.length];
  expect(quiet[0]).toBeLessThan(6);
  await wait(100);
  expect([exchangesA(), exchangesB(), connection.sent.length]).toEqual(quiet);

  const { heldUntil = 0 } = copyToRelay(a, relayA);
  expect(heldUntil).toBeGreaterThan(Date.now() - 1000);
  await wait(Math.max(0, heldUntil - Date.now()) + 50);
  expect(copyToRelay(a, relayA)).toEqual({ heldUntil: undefined });
  await waitUntil(() => getRecipe(b, future)?.title === 'Del futuro');
  expectEqualContent(relayA, relayB, server);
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
    const count = connection.sent.length;
    await wait(50);
    expect(connection.sent).toHaveLength(count);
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
  const lost = await connect(server, relay, { loseAfter: 3 });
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
