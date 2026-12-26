import { countNested, SYNC_MESSAGE_LIMITS, SYNC_PING } from '@apps/shared';
import type { MergeableStore } from 'tinybase';
import { createCustomSynchronizer } from 'tinybase/synchronizers';

import { type ContentHashes, readServerHashes } from '../first-sync';
import type { Relay } from '../relay';

/** A relay connected to a server's store with TinyBase's own synchronizer, for tests. */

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

type Synchronizer = ReturnType<typeof createCustomSynchronizer>;

export type Connection = Readonly<{
  /** The device's side. */
  synchronizer: Synchronizer;
  sent: string[];
  isOpen: () => boolean;
  /** The last content hashes that the server sent. */
  serverHashes: () => ContentHashes | undefined;
  /** Offers the server what TinyBase didn't send by itself: what only got a new time. */
  save: () => Promise<void>;
  /** Asks the server for what is new and its hashes, until they are those of the relay. */
  catchUp: () => Promise<void>;
  /** Whether nothing is on its way and nobody is doing anything. */
  isQuiet: () => boolean;
  close: () => Promise<void>;
}>;

type ConnectionOptions = Readonly<{
  limit?: number;
  /** After how many messages from the server it closes. */
  loseAfter?: number;
  /**
   * How long an answer may take (seconds). Long enough for a slow computer; a test
   * whose connection closes with questions still open needs less.
   */
  answerLimit?: number;
}>;

const open = new Set<Connection>();

/** Call it after each test. */
export async function closeConnections() {
  await Promise.all([...open].map((connection) => connection.close()));
}

/**
 * Connects a relay to the server's store, through messages as text, as over a
 * WebSocket. A message larger than `limit` closes it, as in the room.
 */
export async function connect(
  server: MergeableStore,
  relay: Relay,
  {
    limit = SYNC_MESSAGE_LIMITS.characters,
    loseAfter = Infinity,
    answerLimit = 20,
  }: ConnectionOptions = {},
): Promise<Connection> {
  let isOpen = true;
  let received = 0;
  let onTheWay = 0;
  let serverHashes: ContentHashes | undefined;
  const sent: string[] = [];
  const receivers: { client?: Receive; server?: Receive } = {};

  function deliver(to: 'client' | 'server', text: string) {
    onTheWay++;
    setTimeout(() => {
      onTheWay--;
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
    answerLimit,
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
    answerLimit,
    undefined,
    (_from, id, message, body) => {
      serverHashes = readServerHashes(id, message, body) ?? serverHashes;
    },
    onIgnoredError,
  );
  const connection: Connection = {
    synchronizer: clientSide,
    sent,
    isQuiet: () => onTheWay === 0 && clientSide.getStatus() === 0 && serverSide.getStatus() === 0,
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

export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const hashOf = (store: Pick<MergeableStore, 'getMergeableContentHashes'>) =>
  store.getMergeableContentHashes().join(':');

export async function waitUntil(isTrue: () => boolean) {
  for (let count = 0; !isTrue(); count++) {
    if (count > 400) {
      throw new Error('Waited too long');
    }
    await wait(5);
  }
}
