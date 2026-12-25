import { createMergeableStore, type MergeableStore } from 'tinybase';

import { type AppStore, createAppStore } from '@/store/create-store';
import { createDeletionKeeper } from '@/store/keep-deletions';
import { exportContent, mergeContent } from '@/store/mergeable-content';
import { createFirstRelay, createRelay, type Relay } from '@/store/relay';

import type { SyncChannel } from '../channel';
import { createSyncScheduler, type SyncProgress, type SyncScheduler } from '../scheduler';

/** A server without a network, and devices with the scheduler, all on jest's fake timers. */

/** How long a message takes. */
export const DELAY_MS = 40;

export type Step =
  'merge' | 'load' | 'loaded' | 'save' | 'send' | 'saveToDisk' | 'savedToDisk' | 'firstSyncDone';

export type FakeSpace = Readonly<{
  server: MergeableStore;
  connect: (relay: Relay, onStep: (step: Step) => void) => SyncChannel & { close: () => void };
}>;

const apply = (from: MergeableStore, to: MergeableStore) =>
  to.applyMergeableChanges(from.getMergeableContent());
const hashOf = (store: MergeableStore) => store.getMergeableContentHashes().join(':');

/**
 * Like TinyBase and the room: what changes in the relay only leaves with `save`
 * here, and a moment later. The server tells the other devices by itself, but
 * says its hashes only when it is asked with `load`.
 */
export function createFakeSpace(): FakeSpace {
  const server = createMergeableStore(undefined, undefined, Infinity);
  const relays = new Set<Relay>();
  return {
    server,
    connect(relay, onStep) {
      relays.add(relay);
      let isLoading = false;
      let hashes: [number, number] | undefined;
      const listeners = new Set<() => void>();
      const setLoading = (value: boolean) => {
        isLoading = value;
        [...listeners].forEach((listener) => listener());
      };
      return {
        isIdle: () => !isLoading,
        watch(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        serverHashes: () => hashes,
        async save() {
          onStep('save');
          if (isLoading) {
            return; // As TinyBase does.
          }
          setTimeout(() => {
            if (!relays.has(relay) || hashOf(relay) === hashOf(server)) {
              return;
            }
            apply(relay, server);
            setTimeout(() => {
              [...relays]
                .filter((other) => other !== relay)
                .forEach((other) => apply(server, other));
            }, DELAY_MS);
          }, DELAY_MS);
        },
        async load() {
          onStep('load');
          setLoading(true);
          await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
          if (relays.has(relay)) {
            apply(server, relay);
            hashes = server.getMergeableContentHashes();
          }
          setLoading(false);
          onStep('loaded');
        },
        close: () => relays.delete(relay),
      };
    },
  };
}

export type FakeDevice = {
  store: AppStore;
  /** What is saved on the device, as text. */
  disk: string;
  /** Whether it has synced with this space before. */
  joined: boolean;
  /** Everything that the scheduler asked for, in order. */
  steps: Step[];
  progress: SyncProgress[];
  /** Called at each step, before it happens. It may throw. */
  onStep: (step: Step) => unknown;
  relay: Relay;
  channel: SyncChannel | undefined;
  scheduler: SyncScheduler | undefined;
  /** Loses every message from now on, without the scheduler knowing. */
  loseMessages: () => void;
  connect: (partSize?: number) => void;
  disconnect: () => void;
  /** Closes the app and opens it: only what is on the disk is left. */
  reopen: () => Promise<void>;
};

export function createFakeDevice(space: FakeSpace, fill?: (store: AppStore) => void): FakeDevice {
  const store = createAppStore();
  fill?.(store);
  let close = () => {};
  const device: FakeDevice = {
    store,
    disk: exportContent(store).text,
    joined: false,
    steps: [],
    progress: [],
    onStep: () => undefined,
    relay: createRelay(),
    channel: undefined,
    scheduler: undefined,
    loseMessages: () => close(),
    connect(partSize) {
      device.disconnect();
      const { store: opened } = device;
      const onStep = (step: Step) => {
        device.steps.push(step);
        device.onStep(step);
      };
      const relay = device.joined ? createRelay() : createFirstRelay();
      const channel = space.connect(relay, onStep);
      const deletions = createDeletionKeeper(opened);
      device.relay = relay;
      device.channel = channel;
      device.scheduler = createSyncScheduler({
        store: opened,
        relay,
        channel,
        merge: async (merge) => {
          onStep('merge');
          return deletions.merge(merge);
        },
        now: Date.now,
        serverNow: () => {
          onStep('send');
          return Date.now();
        },
        async saveToDisk() {
          onStep('saveToDisk');
          const { text } = exportContent(opened);
          await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
          device.disk = text;
          onStep('savedToDisk');
          return true;
        },
        onFirstSyncDone() {
          onStep('firstSyncDone');
          device.joined = true;
        },
        onProgress: (progress) => device.progress.push(progress),
      });
      if (partSize !== undefined) {
        device.scheduler.setPartSize(partSize);
      }
      close = () => channel.close();
    },
    disconnect() {
      device.scheduler?.stop();
      device.scheduler = undefined;
      close();
    },
    async reopen() {
      device.disconnect();
      const again = createAppStore();
      await createDeletionKeeper(again).merge(() => mergeContent(again, device.disk));
      device.store = again;
    },
  };
  return device;
}
