import type { AppStore } from '@/store/create-store';
import { finishFirstDownload } from '@/store/first-sync';
import type { Relay } from '@/store/relay';

import type { SyncChannel } from './channel';
import { type Delivery, hashOf } from './delivery';
import type { Waits } from './waits';

/**
 * Downloads all that the space has into the relay of a first sync, brings back
 * the samples that others still have, and saves them. Only then can anything be
 * uploaded: if the app closed with the samples back only in memory, the next
 * upload would delete them everywhere.
 */
export async function downloadFirst(
  { store, relay }: Readonly<{ store: AppStore; relay: Relay }>,
  saveToDisk: () => Promise<boolean>,
  channel: SyncChannel,
  delivery: Delivery,
  waits: Waits,
): Promise<void> {
  await delivery.loadUntil(async () => {
    const serverHashes = channel.serverHashes();
    const before = hashOf(relay);
    const isWhole =
      serverHashes !== undefined && (await finishFirstDownload(store, relay, serverHashes));
    waits.check();
    const downloaded = hashOf(relay);
    if (downloaded !== before) {
      delivery.add(0); // It also finishes the deletions in the relay.
    }
    if (!isWhole) {
      return false;
    }
    if (!(await waits.answer(saveToDisk))) {
      throw new Error('The first download could not be saved on this device');
    }
    // One more sample that was deleted here may have arrived while it was being saved.
    return hashOf(relay) === downloaded;
  }, 'The first download did not end');
}
