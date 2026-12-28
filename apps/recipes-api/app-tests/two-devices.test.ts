import { SYNC_PING } from '@apps/shared';
import { expect, it } from 'vitest';
import { timeOf } from '@/store/change-times';
import type { AppStore } from '@/store/create-store';
import { deleteMarkedRecipes } from '@/store/deletion-rule';
import { applyStamped, type Stamp } from '@/store/mergeable-stamps';
import { hasRecipe, moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { deleteRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { addSampleRecipes, SAMPLE_ID_PREFIX } from '@/store/sample-recipes';
import { SYNCED, until } from './device';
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

it('recovers a recently deleted recipe with an edit made elsewhere, and ends it on both at once', async () => {
  const one = await addDevice({ fill: fillWith(2, make) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  const [id = ''] = listRecipeIds(one.store);

  two.close();
  moveToRecentlyDeleted(one.store, id);
  updateRecipe(two.store, id, recipe({ title: 'Editada' }));
  await untilEqual(one);
  await two.open();
  await until(() => expect(hasRecipe(two.store, id)).toBe(false));
  await untilEqual(one, two);
  expect(listRecipeIds(two.store)).toHaveLength(1);

  recoverRecipe(two.store, id);
  await until(() => expect(hasRecipe(one.store, id)).toBe(true));
  await untilEqual(one, two);
  expect(one.store.getCell('recipes', id, 'title')).toBe('Editada');

  moveToRecentlyDeleted(one.store, id);
  await until(() => expect(hasRecipe(two.store, id)).toBe(false));
  await untilEqual(one, two);
  for (const { store } of [one, two]) {
    applyStamped(store, deleteMarkedRecipes(store, [id]));
  }
  await untilEqual(one, two);
  expect(one.store.getRowIds('recipes')).toHaveLength(1);
  expect(two.store.getTables()).toEqual(one.store.getTables());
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

it('rests after both wrote different things with the same date, as two restores can', async () => {
  const write = (store: AppStore, title: string) => {
    const time = timeOf(1, title);
    const cell = <Value>(value: Value): Stamp<Value> => [value, time];
    const recipes = { old: { createdAt: cell(1), title: cell(title), updatedAt: cell(1) } };
    applyStamped(store, { recipes });
  };
  const one = await addDevice();
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  write(one.store, 'Una');
  write(two.store, 'Otra');
  await untilEqual(one, two);
  // With a tie this never ends: the room's hash is never its own, so it asks again and again.
  two.close();
  await two.open();
  await untilEqual(one, two);
  updateRecipe(two.store, 'old', recipe({ title: 'Editada' }));
  await until(() => expect(one.store.getCell('recipes', 'old', 'title')).toBe('Editada'));
  await untilEqual(one, two);
});

it('goes on uploading, and rests, after a tie that nothing settles', async () => {
  // One time for everything, whatever it says.
  const write = (store: AppStore, title: string, ids: readonly string[]) => {
    const cell = <Value>(value: Value): Stamp<Value> => [value, timeOf(1)];
    const row = { createdAt: cell(1), title: cell(title), updatedAt: cell(1) };
    applyStamped(store, { recipes: Object.fromEntries(ids.map((id) => [id, row])) });
  };
  const titles = (store: AppStore) => ['a', 'b'].map((id) => store.getCell('recipes', id, 'title'));
  const one = await addDevice({ fill: (store) => write(store, 'Una', ['a', 'b']) });
  await untilEqual(one);
  const two = await addDevice({
    code: one.code,
    isKnown: true,
    fill: (store) => write(store, 'Otra', ['a', 'b']),
  });
  fillWith(1, make)(two.store); // While it still tries.
  await until(() => expect(two.tickets).toBe(2));
  await until(() => expect(two.state).toEqual(SYNCED));
  await untilEqual(one);
  expect(one.store.getRowIds('recipes')).toHaveLength(3);

  fillWith(1, make)(two.store);
  await until(() => expect(one.store.getRowIds('recipes')).toHaveLength(4));
  await untilEqual(one);
  await until(() => expect(two.state).toEqual(SYNCED));
  expect(two.store.getRowIds('recipes')).toHaveLength(4);
  expect([titles(one.store), titles(two.store)]).toEqual([
    ['Una', 'Una'],
    ['Otra', 'Otra'],
  ]);
  expect([one.tickets, two.tickets]).toEqual([1, 2]);
  expect([one.closeCodes, two.closeCodes]).toEqual([[], []]);
  const sent = two.sent.length;
  await new Promise((resolve) => setTimeout(resolve, 1_000)); // 20 s of the app's pauses.
  expect(two.sent.slice(sent).filter((text) => text !== SYNC_PING.request)).toEqual([]);

  updateRecipe(two.store, 'a', recipe({ title: 'Editada' }));
  await until(() => expect(titles(one.store)).toEqual(['Editada', 'Una']));
});
