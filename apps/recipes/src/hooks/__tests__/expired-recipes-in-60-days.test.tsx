import {
  almostOver,
  comeBackAfter,
  DAY,
  id,
  isOnDevice,
  join,
  leave,
  one,
  openEachDay,
  pass,
  SECOND,
  two,
  setUpTwoDevices,
} from './expired-recipes-setup';

import { act } from 'react';

import { hasRecipe, moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { updateRecipe } from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';

/** What happens to a deleted recipe as the days pass, apart as so many days take long. */

setUpTwoDevices();

it('deletes on all when the 60 days are over, not the 30 that the app promises, and it has just heard from the server', async () => {
  await almostOver();
  // Days 31 and 59.
  for (const days of [30, 28]) {
    await comeBackAfter(days * DAY);
    await pass(5 * SECOND);
    expect([one, two].map(isOnDevice)).toEqual([true, true]);
  }
  await comeBackAfter(2 * DAY);
  await pass(10 * SECOND);
  expect([one, two].map(isOnDevice)).toEqual([false, false]);
  expect(one.store.getRowCount('recipes')).toBe(1);
});

describe('a device that recovers it offline on day 29', () => {
  /** It connects again on this day. The first one connects a few times before. */
  async function recoverThenSyncOn(day: number) {
    const start = await almostOver();
    await act(async () => two.hide());
    const passUntil = (then: number) => pass(start + then * DAY - Date.now());
    /** Only the first one connects. */
    const oneConnects = async () => {
      await act(async () => one.hide());
      await pass(120 * SECOND);
      await act(async () => one.show());
      await pass(10 * SECOND);
    };
    await passUntil(29);
    await act(async () => void recoverRecipe(two.store, id));
    for (const then of [31, 45, 61].filter((other) => other < day)) {
      await passUntil(then);
      await oneConnects();
      expect(hasRecipe(one.store, id)).toBe(false);
    }
    await passUntil(day);
    await act(async () => two.show());
    await pass(10 * SECOND);
  }

  it('gets it back on all if it connects on day 50', async () => {
    await recoverThenSyncOn(50);
    expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
    expect(two.lost).toEqual([]);
    // Nor is it deleted when the 60 days would be over.
    await comeBackAfter(20 * DAY);
    await pass(10 * SECOND);
    expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
  });

  it('loses it on day 62, and is told', async () => {
    await recoverThenSyncOn(62);
    expect([one, two].map(isOnDevice)).toEqual([false, false]);
    expect(two.lost).toEqual([{ id, title: 'Mole' }]);
  });
});

it.each(['one, again', 'another'])(
  'does not count in a space the days out of it, on joining %s',
  async (next) => {
    await join('one');
    await pass(5 * SECOND);
    await leave();
    moveToRecentlyDeleted(one.store, id);
    await openEachDay(61);
    expect(isOnDevice(one)).toBe(true);
    await join(next);
    await pass(10 * SECOND);
    // Now the others see it deleted, with all their days to recover it.
    expect([one, two].map(isOnDevice)).toEqual([true, true]);
    expect(hasRecipe(two.store, id)).toBe(false);
    recoverRecipe(two.store, id);
    await pass(10 * SECOND);
    expect(hasRecipe(one.store, id)).toBe(true);
  },
);

it('deletes nothing that others recovered if the connection died in silence', async () => {
  const start = await almostOver();
  await comeBackAfter(58 * DAY);
  // It stays open until just after the end, and then nothing arrives any more.
  await pass(start + 60 * DAY + 60 * SECOND - Date.now());
  const socket = one.socket();
  socket.isDead = true;
  await act(async () => void recoverRecipe(two.store, id));
  await pass(5 * SECOND);
  const other = one.store.getRowIds('recipes').find((rowId) => rowId !== id) ?? '';
  await act(async () => void updateRecipe(one.store, other, pastaInput({ title: 'Flan 2' })));
  await pass(5 * SECOND);
  // It still thinks that it is connected, and that the recipe is deleted.
  expect(one.socket()).toBe(socket);
  expect(socket.closedWith).toBeUndefined();
  expect(hasRecipe(one.store, id)).toBe(false);
  expect(isOnDevice(one)).toBe(true);
  await pass(180 * SECOND);
  expect(one.socket()).not.toBe(socket);
  expect([one, two].map(({ store }) => hasRecipe(store, id))).toEqual([true, true]);
});
