import { vi } from 'vitest';
import type { SyncAccess, TicketAnswer } from '@/sync/access';
import { createSyncConnection, type SyncConnection, type SyncState } from '@/sync/connection';
import { CONNECT_LIMIT_MS } from '@/sync/link';
import type { LostRecipe } from '@/sync/lost-recipes';
import type { Surroundings } from '@/sync/surroundings';
import { ANSWER_LIMIT_MS, setRealTimer } from '@/sync/waits';
import { type AppStore, createAppStore } from '@/store/create-store';
import { createDeviceStorage } from '@/store/device-storage';
import { createRelay } from '@/store/relay';
import { copyToRelay } from '@/store/relay-copy';

/** How long a test waits for something. Only a failure takes this long, also on a slow computer. */
const PATIENCE_MS = 60_000;
/** The app's pauses are this many times shorter: a retry after 30 s comes after 1.5 s. */
const HURRY = 20;
/** How long the app waits for an answer. These are not shorter, for slow computers. */
const LIMITS = [CONNECT_LIMIT_MS, ANSWER_LIMIT_MS];

/** Waits until `check` no longer throws. */
export const until = <Result>(check: () => Result | Promise<Result>) =>
  vi.waitFor(check, { timeout: PATIENCE_MS, interval: 20 });

/** What a device calls its space, until it goes to another. */
export const SPACE = 'space-1';

/** Connected, with nothing left to do. */
export const SYNCED: SyncState = {
  status: 'synced',
  isWorking: false,
  recipesLeft: 0,
  heldUntil: undefined,
  hasProblem: false,
};

export type DeviceOptions = Readonly<{
  getTicket: (signal?: AbortSignal) => Promise<TicketAnswer>;
  /** Its place as the app keeps it, instead of the test's own. */
  access?: SyncAccess;
  openSocket: (ticket: string) => WebSocket;
  /** What it has before it connects. */
  fill?: (store: AppStore) => void;
  /** Whether it had finished its first sync with the space before. */
  isKnown?: boolean;
  /** What it calls its space. */
  spaceId?: string;
}>;

/** A phone with the app's own store and sync code. Only its disk and its screen are not real. */
export class Device {
  readonly store = createAppStore();
  /** Every state so far. */
  readonly states: SyncState[] = [];
  readonly lost: LostRecipe[] = [];
  /** What the app keeps outside the store. */
  readonly kept = new Map<string, string>();
  readonly sent: string[] = [];
  readonly received: string[] = [];
  /** Why each connection was closed by the other side. */
  readonly closeCodes: number[] = [];
  tickets = 0;
  getTicket: DeviceOptions['getTicket'];
  /** Which messages are so slow that they never get there in time. */
  isTooSlow: (message: string) => boolean = () => false;
  connection: SyncConnection | undefined;

  /** Another one is used the next time that it opens. */
  access: SyncAccess | undefined;

  private readonly spaceId: string;
  private readonly openSocket: DeviceOptions['openSocket'];
  private readonly watchers = new Set<() => void>();
  private isShown = true;
  private isKnown: boolean;

  constructor({
    getTicket,
    access,
    openSocket,
    fill,
    isKnown = false,
    spaceId = SPACE,
  }: DeviceOptions) {
    this.spaceId = spaceId;
    this.getTicket = getTicket;
    this.access = access;
    this.openSocket = openSocket;
    this.isKnown = isKnown;
    fill?.(this.store);
  }

  get state(): SyncState | undefined {
    return this.states.at(-1);
  }

  /** What its relay has once it is up to date. */
  get hashes(): string {
    const relay = createRelay(undefined, this.spaceId);
    copyToRelay(this.store, relay);
    return relay.getMergeableContentHashes().join(':');
  }

  async open(): Promise<void> {
    const storage = createDeviceStorage(
      this.store,
      () => ({ load: async () => {}, save: async () => {}, close: () => {} }),
      () => {},
      () => {},
    );
    await storage.start(() => {});
    const connection = createSyncConnection({
      store: this.store,
      storage,
      access: this.access ?? this.createAccess(),
      surroundings: this.createSurroundings(),
      onRecipesLost: (recipes) => this.lost.push(...recipes),
    });
    const note = () => this.states.push(connection.getState());
    note();
    connection.watch(note);
    this.connection = connection;
  }

  close(): void {
    this.connection?.stop();
  }

  /** Leaves the app and comes back, which makes it check the connection. */
  switchApps(): void {
    for (const isShown of [false, true]) {
      this.isShown = isShown;
      this.watchers.forEach((tell) => tell());
    }
  }

  private createAccess(): SyncAccess {
    return {
      spaceId: this.spaceId,
      getTicket: (signal) => {
        this.tickets++;
        return this.getTicket(signal);
      },
      firstSyncDone: () => this.isKnown,
      markFirstSyncDone: () => (this.isKnown = true),
    };
  }

  private createSurroundings(): Surroundings {
    return {
      openSocket: (ticket) => this.watchSocket(this.openSocket(ticket)),
      isVisible: () => this.isShown,
      watchVisibility: (onChange) => {
        this.watchers.add(onChange);
        return () => this.watchers.delete(onChange);
      },
      isOnline: () => true,
      watchOnline: () => () => {},
      storage: {
        getItem: (key) => this.kept.get(key) ?? null,
        setItem: (key, value) => void this.kept.set(key, value),
      },
      now: Date.now,
      monotonicNow: () => performance.now(),
      random: () => 0,
      setTimer: (action, ms) => setRealTimer(action, LIMITS.includes(ms) ? ms : ms / HURRY),
    };
  }

  private watchSocket(socket: WebSocket): WebSocket {
    socket.addEventListener('message', ({ data }) => this.received.push(String(data)));
    const noteClose = ({ code }: CloseEvent) => this.closeCodes.push(code);
    socket.addEventListener('close', noteClose);
    const close = socket.close.bind(socket);
    socket.close = (code) => {
      socket.removeEventListener('close', noteClose);
      close(code);
    };
    const send = socket.send.bind(socket);
    socket.send = (data) => {
      const message = String(data);
      this.sent.push(message);
      if (!this.isTooSlow(message)) {
        send(message);
      }
    };
    return socket;
  }
}
