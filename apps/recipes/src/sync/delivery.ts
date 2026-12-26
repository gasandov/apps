import type { Relay } from '@/store/relay';

import type { SyncChannel } from './channel';
import type { Waits } from './waits';

/** How many times in a row the server is asked for something before it counts as an error. */
const MAX_TRIES = 20;
const FIRST_PAUSE_MS = 500;
const LONGEST_PAUSE_MS = 5_000;

export type Delivery = Readonly<{
  /** Notes that the relay has something new for the server, of about this many characters. */
  add: (size: number) => void;
  /** Offers the server what is new, if anything is. */
  offer: () => Promise<void>;
  /** About how many characters may still be on their way. */
  unconfirmed: () => number;
  /** Resolves once the server has all that the relay has. Rejects if it doesn't get it. */
  confirm: () => Promise<void>;
  /**
   * Asks the server for what is new and its hashes, again and again, until
   * `isDone` says so. `what` is for the error if that doesn't happen.
   */
  loadUntil: (isDone: () => boolean | Promise<boolean>, what: string) => Promise<void>;
}>;

export const hashOf = (store: Pick<Relay, 'getMergeableContentHashes'>) =>
  store.getMergeableContentHashes().join(':');

/** Keeps account of what the server has of the relay. */
export function createDelivery(relay: Relay, channel: SyncChannel, waits: Waits): Delivery {
  let mustOffer = false;
  // Nobody knows how much was in the relay when it connected.
  let unconfirmed = Infinity;
  const untilIdle = () => waits.until(channel.isIdle, channel.watch);

  async function offer() {
    if (!mustOffer) {
      return;
    }
    await untilIdle(); // While it loads, TinyBase's `save` does nothing.
    mustOffer = false;
    try {
      await waits.answer(channel.save);
    } catch (error) {
      mustOffer = true;
      throw error;
    }
  }

  async function loadUntil(isDone: () => boolean | Promise<boolean>, what: string) {
    for (let tries = 0; tries < MAX_TRIES; tries++) {
      if (tries > 0) {
        await waits.pause(Math.min(FIRST_PAUSE_MS * 2 ** (tries - 1), LONGEST_PAUSE_MS));
      }
      await offer();
      await untilIdle();
      await waits.answer(channel.load);
      const done = await isDone();
      waits.check();
      if (done) {
        return;
      }
    }
    mustOffer = true;
    throw new Error(what);
  }

  return {
    add(size) {
      unconfirmed += size;
      mustOffer = true;
    },
    offer,
    unconfirmed: () => unconfirmed,
    loadUntil,
    async confirm() {
      await loadUntil(
        () => channel.serverHashes()?.join(':') === hashOf(relay),
        'The server did not get the last changes',
      );
      unconfirmed = 0;
    },
  };
}
