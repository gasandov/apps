import type { ContentHashes } from '@/store/first-sync';

/** The connection of the relay to the server, as the scheduler needs it. */
export type SyncChannel = Readonly<{
  /** Whether it is neither loading nor saving. TinyBase leaves out what changes while it loads. */
  isIdle: () => boolean;
  /** Calls `onChange` whenever `isIdle` may have changed. Returns a way to stop. */
  watch: (onChange: () => void) => () => void;
  /** Sends the relay's hashes, so that the server asks for whatever it doesn't have. */
  save: () => Promise<unknown>;
  /** Brings what is new in the server, and its hashes. */
  load: () => Promise<unknown>;
  /** The last hashes that the server sent (see `readServerHashes`). */
  serverHashes: () => ContentHashes | undefined;
}>;

/** The part of a TinyBase synchronizer used here. */
type Synchronizer<ListenerId> = Readonly<{
  /** 0 is idle: TinyBase's `Status` is a const enum, which can't be read at run time. */
  getStatus: () => number;
  addStatusListener: (listener: () => void) => ListenerId;
  delListener: (listenerId: ListenerId) => unknown;
  save: () => Promise<unknown>;
  load: () => Promise<unknown>;
}>;

/** `serverHashes` keeps what `readServerHashes` finds in the synchronizer's `onReceive`. */
export function createSyncChannel<ListenerId>(
  synchronizer: Synchronizer<ListenerId>,
  serverHashes: () => ContentHashes | undefined,
): SyncChannel {
  return {
    isIdle: () => synchronizer.getStatus() === 0,
    watch(onChange) {
      const listenerId = synchronizer.addStatusListener(onChange);
      return () => synchronizer.delListener(listenerId);
    },
    save: () => synchronizer.save(),
    load: () => synchronizer.load(),
    serverHashes,
  };
}
