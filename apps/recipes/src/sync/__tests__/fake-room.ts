import { SYNC_PING } from '@apps/shared';
import { createMergeableStore, type MergeableStore } from 'tinybase';
import { createCustomSynchronizer } from 'tinybase/synchronizers';

import { type AppStore, createAppStore } from '@/store/create-store';
import { createDeletionKeeper } from '@/store/keep-deletions';

import type { SyncAccess, TicketAnswer } from '../access';
import {
  type ConnectionOptions,
  createSyncConnection,
  type SyncConnection,
  type SyncState,
} from '../connection';
import type { LostRecipe } from '../lost-recipes';
import type { Surroundings } from '../surroundings';
import { setRealTimer } from '../waits';

/** The connection with TinyBase's real client, over sockets that go to a store. On fake timers. */

/** How long a message takes. */
export const DELAY_MS = 20;

type Listener = (event: Readonly<Record<string, unknown>>) => void;
type Receive = Parameters<Parameters<typeof createCustomSynchronizer>[2]>[0];

/** What TinyBase writes for a deleted value. */
const DELETED = '\uFFFC';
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

/** A browser's socket: refuses the codes that browsers refuse, and is slow to say that it closed. */
export class FakeSocket {
  readyState = 0;
  bufferedAmount = 0;
  readonly sent: string[] = [];
  readonly received: string[] = [];
  closedWith: number | undefined;
  /** Whether messages, or only the answers to pings, get lost without anyone knowing. */
  isDead = false;
  private readonly listeners = new Map<string, Set<Listener>>();
  private receive: Receive | undefined;
  private leave: () => void = () => undefined;

  constructor(
    private readonly room: FakeRoom,
    readonly url: string,
  ) {
    setTimeout(() => {
      if (this.readyState === 0 && room.opens) {
        this.open();
      }
    }, DELAY_MS);
  }

  private open() {
    this.readyState = 1;
    const server = createCustomSynchronizer(
      this.room.store,
      (_to, id, message, body) =>
        this.deliver(
          `S\n${JSON.stringify([id, message, body], (_key, value: unknown) =>
            value === undefined ? DELETED : value,
          )}`,
        ),
      (receive) => (this.receive = receive),
      () => undefined,
      30,
    );
    this.leave = () => void server.destroy();
    void server.startSync();
    this.emit('open');
  }

  /** The room, or the network, closes it. */
  drop(code: number) {
    this.readyState = 3;
    this.leave();
    if (code === 1006) {
      this.emit('error', { target: { url: this.url }, message: this.url });
    }
    this.emit('close', { code });
  }

  deliver(text: string) {
    setTimeout(() => {
      if (!this.isDead) {
        this.received.push(text);
        this.emit('message', { data: text });
      }
    }, DELAY_MS);
  }

  emit(type: string, event: Parameters<Listener>[0] = {}) {
    [...(this.listeners.get(type) ?? [])].forEach((listener) => listener(event));
  }

  send(text: string) {
    if (this.readyState === 0) {
      throw new Error('Still connecting');
    }
    this.sent.push(text);
    setTimeout(() => {
      if (this.isDead || this.readyState !== 1) {
        return;
      }
      if (text === SYNC_PING.request) {
        this.deliver(SYNC_PING.reply);
        return;
      }
      const code = this.room.refuse(text);
      if (code !== undefined) {
        this.drop(code);
        return;
      }
      // TinyBase's own text a moment ago, with nothing but its deleted values changed.
      const [id, message, body] = restoreDeleted(
        JSON.parse(text.slice(text.indexOf('\n') + 1)),
      ) as [string, number, unknown];
      this.receive?.('client', id, message, body);
    }, DELAY_MS);
  }

  close(code = 1000) {
    if (code !== 1000 && (code < 3000 || code > 4999)) {
      throw new Error('InvalidAccessError');
    }
    this.closedWith = code;
    this.readyState = 2;
    this.leave();
    setTimeout(() => {
      this.readyState = 3;
      this.emit('close', { code: 1006 });
    }, 45_000);
  }

  addEventListener(type: string, listener: Listener) {
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }

  removeEventListener(type: string, listener: Listener) {
    this.listeners.get(type)?.delete(listener);
  }
}

export type FakeRoom = {
  store: MergeableStore;
  sockets: FakeSocket[];
  /** Whether new sockets open. */
  opens: boolean;
  /** The code to close with instead of reading a message. */
  refuse: (text: string) => number | undefined;
};

export const createFakeRoom = (): FakeRoom => ({
  store: createMergeableStore(undefined, undefined, Infinity),
  sockets: [],
  opens: true,
  refuse: () => undefined,
});

export type FakeApp = {
  store: AppStore;
  connection: SyncConnection;
  /** What the connection gets, to make another one with it. */
  options: ConnectionOptions;
  /** Every state so far. */
  states: SyncState[];
  lost: LostRecipe[];
  /** The kept data of the app. */
  kept: Map<string, string>;
  joined: boolean;
  tickets: number;
  /** What `getTicket` answers. By default, a good one after a moment. */
  answer: (signal: AbortSignal) => Promise<TicketAnswer>;
  isOnline: boolean;
  canSave: boolean;
  socket: () => FakeSocket;
  hide: () => void;
  show: () => void;
  goOnline: () => void;
  /** Ends this one and makes another, as when the app opens again with what it had. */
  reopen: () => void;
};

export const SECRET = 'the-secret-ticket';

/** What each device calls the space. */
export const SPACE = 'space-1';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type FakeAppOptions = Readonly<{
  fill?: (store: AppStore) => void;
  joined?: boolean;
  isVisible?: boolean;
  kept?: Map<string, string>;
  /** What the server says with each ticket. */
  spaceCreatedAt?: number;
  spaceId?: string;
}>;

export function createFakeApp(
  room: FakeRoom,
  {
    fill,
    joined = true,
    isVisible = true,
    kept = new Map(),
    spaceCreatedAt,
    spaceId = SPACE,
  }: FakeAppOptions = {},
): FakeApp {
  const store = createAppStore();
  fill?.(store);
  const visibility = new Set<() => void>();
  const online = new Set<() => void>();
  /** The server's clock: the real one, that nobody can set. */
  const serverStart = Date.now() - performance.now();
  let shown = isVisible;
  const app: Omit<FakeApp, 'connection' | 'options'> = {
    store,
    states: [],
    lost: [],
    kept,
    joined,
    tickets: 0,
    async answer() {
      await pause(DELAY_MS);
      return {
        ticket: `${SECRET}-${app.tickets}`,
        serverTime: serverStart + performance.now(),
        ...(spaceCreatedAt !== undefined && { spaceCreatedAt }),
      };
    },
    isOnline: true,
    canSave: true,
    socket() {
      const socket = room.sockets.at(-1);
      if (socket === undefined) {
        throw new Error('No socket yet');
      }
      return socket;
    },
    hide() {
      shown = false;
      visibility.forEach((tell) => tell());
    },
    show() {
      shown = true;
      visibility.forEach((tell) => tell());
    },
    goOnline() {
      app.isOnline = true;
      online.forEach((tell) => tell());
    },
    reopen() {
      full.connection.stop();
      full.connection = connect();
    },
  };
  const access: SyncAccess = {
    spaceId,
    getTicket(signal) {
      app.tickets++;
      return app.answer(signal);
    },
    firstSyncDone: () => app.joined,
    markFirstSyncDone: () => (app.joined = true),
  };
  const surroundings: Surroundings = {
    openSocket(ticket) {
      const socket = new FakeSocket(room, `wss://api/sync/ws?ticket=${ticket}`);
      room.sockets.push(socket);
      // Only for tests: it has all that the app and TinyBase use.
      return socket as unknown as WebSocket;
    },
    isVisible: () => shown,
    watchVisibility(onChange) {
      visibility.add(onChange);
      return () => visibility.delete(onChange);
    },
    isOnline: () => app.isOnline,
    watchOnline(onOnline) {
      online.add(onOnline);
      return () => online.delete(onOnline);
    },
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
    },
    now: Date.now,
    monotonicNow: () => performance.now(),
    random: () => 0,
    setTimer: setRealTimer,
  };
  const { merge } = createDeletionKeeper(store);
  const options: ConnectionOptions = {
    store,
    access,
    surroundings,
    storage: { merge, save: async () => app.canSave },
    onRecipesLost: (recipes) => app.lost.push(...recipes),
  };
  function connect(): SyncConnection {
    const connection = createSyncConnection(options);
    app.states.push(connection.getState());
    connection.watch(() => app.states.push(connection.getState()));
    return connection;
  }
  const full: FakeApp = Object.assign(app, { options, connection: connect() });
  return full;
}
