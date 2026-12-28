import { expect, it } from 'vitest';
import { findTooLarge } from '@/lib/sync/too-large';
import { createAppStore } from '@/store/create-store';
import { addRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { CLOSE, MAX_CONNECTIONS } from '../src/sync/connections';
import { DAILY_TICKETS } from '../src/sync/tickets';
import { SHARED_DAILY_ROWS } from '../src/sync/write-budget';
import { type Device, SYNCED, until } from './device';
import { fillWith, recipe } from './recipes';
import { useSpaces } from './spaces';

const { worker, addDevice, openSocket, run, untilEqual } = useSpaces();

/** Whether it waits for this reason until tomorrow: some minutes after 00:00 UTC, as clocks are not exact. */
function expectUntilTomorrow({ state }: Device, reason: string) {
  expect(state).toMatchObject({ status: 'waiting', reason });
  const retryAt = state?.status === 'waiting' ? (state.retryAt ?? 0) : 0;
  const tomorrow = Math.ceil(Date.now() / DAY) * DAY;
  expect(retryAt).toBeGreaterThan(tomorrow);
  expect(retryAt).toBeLessThan(tomorrow + 10 * 60_000);
}

const DAY = 24 * 60 * 60_000;
const make = (title: string) => recipe({ title });

it('leaves a removed device out, with its recipes', async () => {
  const one = await addDevice({ fill: fillWith(2, make) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  // A new code disconnects everyone else.
  expect(await one.replaceCode()).toEqual({ code: expect.any(String) });
  await until(() => expect(two.state).toEqual({ status: 'stopped', reason: 'revoked' }));
  expect(two.closeCodes).toEqual([CLOSE.revoked]);

  fillWith(1, make)(one.store);
  await untilEqual(one);
  two.connection?.retry();
  expect(two.state).toEqual({ status: 'connecting' });
  await until(() => expect(two.state).toEqual({ status: 'stopped', reason: 'revoked' }));
  expect(two.store.getRowIds('recipes')).toHaveLength(2);
});

it('stops when the device has too many connections, until the person asks', async () => {
  const one = await addDevice({ fill: fillWith(1, make) });
  await untilEqual(one);
  one.close();
  const others: WebSocket[] = [];
  while (others.length < MAX_CONNECTIONS) {
    const answer = await one.getTicket();
    const socket = openSocket('ticket' in answer ? answer.ticket : '');
    await new Promise((resolve) => socket.addEventListener('message', resolve, { once: true }));
    others.push(socket);
  }
  const { tickets } = one;
  await one.open();
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'tooManyConnections' }));
  expect(one.closeCodes).toEqual([CLOSE.too_many]);
  expect(one.tickets).toBe(tickets + 1);

  others.forEach((socket) => socket.close());
  await until(() => {
    one.connection?.retry(); // The room may not know yet that the others are gone.
    expect(one.state).toEqual(SYNCED);
  });
  await untilEqual(one);
});

it('stops at a recipe that is too large, and goes on once it is shorter', async () => {
  const one = await addDevice({ fill: fillWith(1, make) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  const [id = ''] = listRecipeIds(one.store);
  updateRecipe(one.store, id, recipe({ steps: ['x'.repeat(200_000)] }));
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'spaceFull' }));
  expect(one.closeCodes).toEqual([CLOSE.too_large]);
  expect(two.closeCodes).toEqual([]);
  expect(two.store.getCell('recipes', id, 'title')).toBe('Receta 0');

  updateRecipe(one.store, id, recipe({ title: 'Corta' }));
  one.connection?.retry();
  await until(() => expect(two.store.getCell('recipes', id, 'title')).toBe('Corta'));
  await untilEqual(one, two);
});

it('refuses exactly what the app says is too large', async () => {
  const steps = (length: number) => recipe({ title: `${length}`, steps: ['x'.repeat(length)] });
  const fits = (length: number) => {
    const store = createAppStore();
    addRecipe(store, steps(length));
    return findTooLarge(store) === undefined;
  };
  let [longest, tooLong] = [100_000, 130_000];
  while (tooLong - longest > 1) {
    const middle = Math.floor((longest + tooLong) / 2);
    [longest, tooLong] = fits(middle) ? [middle, tooLong] : [longest, middle];
  }
  const one = await addDevice({ fill: (store) => void addRecipe(store, steps(longest)) });
  await untilEqual(one);
  const id = addRecipe(one.store, steps(tooLong));
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'spaceFull' }));
  expect(findTooLarge(one.store)).toEqual({ kind: 'recipe', id, title: `${tooLong}` });
});

it('tries three times when there are no writes left today, and waits for tomorrow', async () => {
  await run(
    `INSERT INTO sync_writes (id, day, reserved) VALUES (1, date('now'), ?1)
     ON CONFLICT (id) DO UPDATE SET day = excluded.day, reserved = excluded.reserved`,
    SHARED_DAILY_ROWS,
  );
  const one = await addDevice({ fill: fillWith(1, make) });
  const waits = () => one.states.filter(({ status }) => status === 'waiting');
  await until(() => expect(waits()).toHaveLength(3));
  expect(one.closeCodes).toEqual([1, 2, 3].map(() => CLOSE.daily_rows));
  expect(one.tickets).toBe(3);
  expectUntilTomorrow(one, 'dailyChanges');

  await run('DELETE FROM sync_writes');
  await worker.evictDurableObject('SYNC_SPACE', one.room); // It remembers that nothing is left.
  one.connection?.retry();
  await untilEqual(one);
});

it('waits for tomorrow when the device has no tickets left', async () => {
  const one = await addDevice({ fill: fillWith(1, make) });
  await untilEqual(one);
  one.close();
  await run('UPDATE sync_tickets SET issued = ? WHERE sync_device = ?', DAILY_TICKETS, one.entryId);
  const { tickets } = one;
  await one.open();
  await until(() => expectUntilTomorrow(one, 'dailyConnections'));
  expect(one.tickets).toBe(tickets + 1);
});
