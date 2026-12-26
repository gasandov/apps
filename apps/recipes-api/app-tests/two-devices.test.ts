import { SYNC_PING } from '@apps/shared';
import { expect, it } from 'vitest';
import { deleteRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { addSampleRecipes, SAMPLE_ID_PREFIX } from '@/store/sample-recipes';
import { until } from './device';
import { fillWith, recipe } from './recipes';
import { useSpaces } from './spaces';

const { worker, addDevice, openSocket, inspect, untilEqual } = useSpaces();

const make = (title: string) => recipe({ title });

it('keeps two devices and the room equal, from the first sync on', async () => {
  const one = await addDevice({
    fill(store) {
      addSampleRecipes(store);
      fillWith(3, make)(store);
    },
  });
  await untilEqual(one);

  // It deleted a sample before it ever synced, which the other one still has.
  let sample = '';
  const two = await addDevice({
    code: one.code,
    fill(store) {
      addSampleRecipes(store);
      sample = listRecipeIds(store).find((id) => id.startsWith(SAMPLE_ID_PREFIX)) ?? '';
      deleteRecipe(store, sample);
      fillWith(2, make)(store);
    },
  });
  await untilEqual(one, two);
  expect(two.store.hasRow('recipes', sample)).toBe(true);
  expect(one.store.getRowIds('recipes')).toHaveLength(8);
  expect(two.store.getTables()).toEqual(one.store.getTables());

  const [first = '', second = ''] = listRecipeIds(one.store);
  updateRecipe(two.store, first, recipe({ title: 'De la segunda' }));
  updateRecipe(one.store, second, recipe({ title: 'De la primera' }));
  await until(() => {
    expect(one.store.getCell('recipes', first, 'title')).toBe('De la segunda');
    expect(two.store.getCell('recipes', second, 'title')).toBe('De la primera');
  });
  await untilEqual(one, two);

  // One device edits it offline, after the other one deleted it.
  two.close();
  deleteRecipe(one.store, first);
  const deletedAt = Date.now();
  await until(() => expect(Date.now()).toBeGreaterThan(deletedAt));
  updateRecipe(two.store, first, recipe({ title: 'Editada' }));
  await untilEqual(one);
  await two.open();
  await until(() => expect(two.store.hasRow('recipes', first)).toBe(false));
  await untilEqual(one, two);
  expect(one.store.hasRow('recipes', first)).toBe(false);
  expect(two.lost).toEqual([{ id: first, title: 'Editada' }]);
  expect(one.lost).toEqual([]);
  expect([one.closeCodes, two.closeCodes]).toEqual([[], []]);
});

it('connects again when the room restarts', async () => {
  const one = await addDevice({ fill: fillWith(2, make) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  await worker.evictDurableObject('SYNC_SPACE', { ...one.room, webSockets: 'close' });
  await until(() => expect([one.tickets, two.tickets]).toEqual([2, 2]));
  fillWith(1, make)(one.store);
  await until(() => expect(two.store.getRowIds('recipes')).toHaveLength(3));
  await untilEqual(one, two);
  expect([one.tickets, two.tickets]).toEqual([2, 2]);
});

it('gives a new device what the room saved, with every other device closed', async () => {
  const one = await addDevice({ fill: fillWith(2, make) });
  await untilEqual(one);
  one.close();
  // Without its memory, and with nobody who could send the recipes again.
  await worker.evictDurableObject('SYNC_SPACE', { ...one.room, webSockets: 'close' });
  const two = await addDevice({ code: one.code });
  await untilEqual(two);
  expect(two.store.getTable('recipes')).toEqual(one.store.getTable('recipes'));
  expect(two.store.getRowIds('recipes')).toHaveLength(2);
});

it('gets an answer to its pings from a room that sleeps, without waking it', async () => {
  const one = await addDevice({ fill: fillWith(1, make) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  await worker.evictDurableObject('SYNC_SPACE', { ...one.room, webSockets: 'hibernate' });
  const before = await inspect('starts');
  one.switchApps();
  await until(() => expect(one.received).toContain(SYNC_PING.reply));
  expect(one.sent).toContain(SYNC_PING.request);
  expect(await inspect('starts')).toEqual(before);

  fillWith(1, make)(one.store);
  await until(() => expect(two.store.getRowIds('recipes')).toHaveLength(2));
  await untilEqual(one, two);
  expect(await inspect('starts')).not.toEqual(before);
  expect([one.tickets, two.tickets]).toEqual([1, 1]);
});

it('asks for another ticket when its own was already used', async () => {
  const one = await addDevice({ fill: fillWith(1, make) });
  await untilEqual(one);
  one.close();
  const { getTicket } = one;
  let isUsed = false;
  // Another connection uses the first one before it does.
  one.getTicket = async () => {
    const answer = await getTicket();
    if (!isUsed && 'ticket' in answer) {
      isUsed = true;
      const socket = openSocket(answer.ticket);
      await new Promise((resolve) => socket.addEventListener('open', resolve));
      socket.close();
    }
    return answer;
  };
  await one.open();
  await until(() =>
    expect(one.states).toContainEqual(
      expect.objectContaining({ status: 'waiting', reason: 'noConnection' }),
    ),
  );
  await untilEqual(one);
  expect(one.tickets).toBe(3);
});
