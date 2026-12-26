import type { AppStore } from '@/store/create-store';
import { type CheckedRows, checkDeletions } from '@/store/deletion-rule';
import type { MergeKeepingDeletions } from '@/store/keep-deletions';
import { applyStamped } from '@/store/mergeable-stamps';
import type { Relay } from '@/store/relay';
import { copyFromRelay } from '@/store/relay-copy';
import { copyPartToRelay, type PartResult } from '@/store/upload-parts';

import { type Delivery, hashOf } from './delivery';

/** What an exchange needs from the app. */
export type ExchangeAccess = Readonly<{
  store: AppStore;
  relay: Relay;
  /** `DeviceStorage.merge`: makes deletions win, and removes the photos of deleted recipes. */
  merge: MergeKeepingDeletions;
  /** This device's clock (ms). Neither clock may throw. */
  now: () => number;
  /** The server's clock (ms), as well as it is known. */
  serverNow: () => number;
}>;

export type Exchange = Readonly<{
  /** Makes deletions win in the relay, copies to the saved store what is new, and the same there. */
  receive: () => Promise<void>;
  /**
   * Copies to the relay as much as fits in one part. The synchronizer must be idle.
   * Call `receive` next, which makes deletions win over what was just copied.
   */
  send: (size: number) => PartResult;
  /** How long (ms) until the first change that was left out can go; undefined if none was. */
  heldFor: () => number | undefined;
}>;

/**
 * The two halves of an exchange between the saved store and the relay. `write`
 * runs every change that is made here, so that the scheduler can tell them from
 * those of other people.
 */
export function createExchange(
  { store, relay, merge, now, serverNow }: ExchangeAccess,
  delivery: Delivery,
  write: (action: () => void) => void,
): Exchange {
  let checked: CheckedRows | undefined;
  /** The relay's hash when it was last copied to the saved store. */
  let received: string | undefined;
  let heldHere: number | undefined;
  let heldThere: number | undefined;

  function finishRelayDeletions() {
    const check = checkDeletions(relay, checked);
    applyStamped(relay, check.changes);
    checked = check.checked;
  }

  /** Runs something that may change the relay, and notes it for the server if it did. */
  function writeToRelay(action: () => number) {
    const before = hashOf(relay);
    let size = 0;
    try {
      write(() => (size = action()));
    } finally {
      if (hashOf(relay) !== before) {
        delivery.add(size);
      }
    }
  }

  return {
    async receive() {
      if (heldHere === undefined && hashOf(relay) === received) {
        return;
      }
      let copied: string | undefined;
      await merge(async () => {
        writeToRelay(() => {
          finishRelayDeletions();
          return 0;
        });
        write(() => (heldHere = copyFromRelay(relay, store, now()).heldUntil));
        copied = hashOf(relay);
      });
      received = copied;
    },
    send(size) {
      const time = serverNow();
      let result: PartResult = { done: true, size: 0, recipesLeft: 0, heldUntil: undefined };
      writeToRelay(() => {
        result = copyPartToRelay(store, relay, { size, now: time });
        return result.size;
      });
      heldThere = result.heldUntil;
      return result;
    },
    heldFor() {
      const waits = [
        ...(heldHere === undefined ? [] : [heldHere - now()]),
        ...(heldThere === undefined ? [] : [heldThere - serverNow()]),
      ];
      return waits.length === 0 ? undefined : Math.max(0, Math.min(...waits));
    },
  };
}
