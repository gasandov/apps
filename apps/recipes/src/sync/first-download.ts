import type { AppStore } from '@/store/create-store';
import { endFirstSync, restoreSamples } from '@/store/first-sync';
import type { Relay } from '@/store/relay';

import type { SyncChannel } from './channel';
import { type Delivery, hashOf } from './delivery';
import type { Waits } from './waits';

export type FirstSyncAccess = Readonly<{
  /** `DeviceStorage.save`: true only if everything is really written. */
  saveToDisk: () => Promise<boolean>;
  /**
   * The samples are back and saved, so this space is no longer new to the device.
   * It runs in the same instant as the first upload: note it at once, or start to
   * without waiting. If it throws, nothing is uploaded and the first sync starts
   * again. If the app closes just after it, the next sync uploads what is missing.
   * Until then the server doesn't know which samples were deleted here, so one that
   * another device adds meanwhile is deleted there later. If the app closes before
   * the note is written, the next sync is a first one again, which may only bring
   * back a sample deleted meanwhile.
   */
  onFirstSyncDone: () => void;
}>;

const createError = () => new Error('The first download did not end');

type Connected = Readonly<{
  store: AppStore;
  relay: Relay;
  channel: SyncChannel;
  delivery: Delivery;
  waits: Waits;
}>;

/**
 * Downloads all that the space has into the relay of a first sync, brings back
 * the samples that others still have, saves them, and runs `receive` and `send`,
 * the first exchange. If the app closed with the samples back only in memory, the
 * next upload would delete them everywhere.
 *
 * All that takes time comes before the last look for deleted samples. From then
 * on to `send` nothing waits, so no other one can arrive.
 */
export async function runFirstSync(
  { store, relay, channel, delivery, waits }: Connected,
  { saveToDisk, onFirstSyncDone }: FirstSyncAccess,
  receive: () => Promise<void>,
  send: () => void,
): Promise<void> {
  await delivery.loadUntil(async () => {
    const serverHashes = channel.serverHashes();
    const before = hashOf(relay);
    const isRestored =
      serverHashes !== undefined && (await restoreSamples(store, relay, serverHashes));
    waits.check();
    if (hashOf(relay) !== before) {
      delivery.add(0); // It also finishes the deletions in the relay.
    }
    if (!isRestored) {
      return false;
    }
    if (!(await waits.answer(saveToDisk))) {
      throw new Error('The first download could not be saved on this device');
    }
    await receive();
    await waits.until(channel.isIdle, channel.watch);
    if (!endFirstSync(store, relay, onFirstSyncDone)) {
      return false;
    }
    send();
    return true;
  }, createError);
}
