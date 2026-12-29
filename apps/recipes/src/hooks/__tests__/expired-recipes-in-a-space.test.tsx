import {
  almostOver,
  comeBackAfter,
  DAY,
  hideBothFor,
  id,
  isOnDevice,
  leave,
  mockNow,
  one,
  pass,
  room,
  SECOND,
  two,
  setUpTwoDevices,
} from './expired-recipes-setup';

import { SYNC_PING } from '@apps/shared';
import { act } from 'react';

import { hasRecipe, recoverRecipe } from '@/store/recently-deleted';
import { UP_TO_DATE_LIMIT_MS } from '@/sync/link';

/** What may still arrive, or go wrong, just before a recipe is deleted for good. */

setUpTwoDevices();

describe('with a save that takes long just before deleting', () => {
  /** Lets the save end, once something else has happened. */
  let finish: (saved: boolean) => void;
  beforeEach(async () => {
    await almostOver();
    mockNow.save = () => new Promise((resolve) => (finish = resolve));
    await comeBackAfter(61 * DAY);
    await pass(5 * SECOND);
  });
  const end = async () => {
    mockNow.save = async () => true;
    await act(async () => finish(true));
    return isOnDevice(one);
  };

  it('deletes if nothing changed meanwhile', async () => {
    expect(await end()).toBe(false);
  });

  it.each([
    ['the device slept, and a clock stopped', () => jest.setSystemTime(Date.now() + DAY)],
    ['it took too long', () => pass(UP_TO_DATE_LIMIT_MS)],
    [
      'it took too long, and someone set the clock',
      async () => {
        await pass(UP_TO_DATE_LIMIT_MS + SECOND);
        jest.setSystemTime(Date.now() - UP_TO_DATE_LIMIT_MS);
      },
    ],
    ['the connection ended', () => act(async () => one.socket().drop(1006))],
    ['the device left the space', leave],
  ])('keeps it if %s', async (_what, happen) => {
    await happen();
    expect(await end()).toBe(true);
  });

  it('keeps it if a recovery has arrived, and is not in the store yet', async () => {
    const { received } = one.socket();
    const before = received.length;
    await act(async () => void recoverRecipe(two.store, id));
    while (!received.slice(before).some((text) => text.includes(id))) {
      await pass(10); // Jest ends it if it never comes.
    }
    await pass(200); // It is in the relay, and the next exchange waits for a second.
    expect(hasRecipe(one.store, id)).toBe(false);
    expect(await end()).toBe(true);
    await pass(10 * SECOND);
    expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
  });
});

it.each([1, 2, 3, 4, 5, 6, 7, 8])(
  'deletes nothing that others recovered before it sent message %i, if it looked after that',
  async (count) => {
    await almostOver();
    await hideBothFor(61 * DAY);
    // Nobody knows yet: that one is hidden, so it doesn't connect.
    await act(async () => void recoverRecipe(two.store, id));
    const sent = () => one.socket().sent.filter((text) => text !== SYNC_PING.request).length;
    /** How many messages it had sent when it looked. It doesn't look if nothing is deleted. */
    let sentAtLook: number | undefined;
    mockNow.save = async () => {
      sentAtLook ??= sent();
      return true;
    };
    const connections = room.sockets.length;
    await act(async () => one.show());
    for (let step = 0, isRecovered = false; step < 1_000; step++) {
      if (!isRecovered && room.sockets.length > connections && sent() >= count) {
        isRecovered = true;
        room.store.applyMergeableChanges(two.store.getMergeableContent());
      }
      await pass(5);
    }
    const lookedBefore = sentAtLook !== undefined && sentAtLook < count;
    expect(lookedBefore || hasRecipe(one.store, id)).toBe(true);
  },
);
