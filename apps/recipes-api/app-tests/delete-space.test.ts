import { expect, it } from 'vitest';
import { getRecipe, updateRecipe } from '@/store/recipes';
import { CLOSE } from '../src/sync/connections';
import { SYNCED, until } from './device';
import { fillWith, fullRecipe, recipe } from './recipes';
import { useSpaces } from './spaces';

/** «Eliminar mis datos de la nube» (task S9), with the app's code, the real routes and the real room. */

const { addDevice, createClient, inspect, run, untilEqual, worker } = useSpaces({
  SYNC_CREATE_IP_LIMIT: 100,
  SYNC_JOIN_IP_LIMIT: 100,
});
type Member = Awaited<ReturnType<typeof addDevice>>;

const make = (title: string) => recipe({ title });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const storedBy = async ({ room }: Member) => JSON.parse(await inspect(`stored/${room.name}`));
const EMPTY = { tables: {}, hasAlarm: false };

/** The rows that D1 has of a space: itself, its codes, its devices and their tickets. */
async function rowsOf({ room, entryId }: Member) {
  const row = await run(
    `SELECT (SELECT count(*) FROM sync_spaces WHERE id = ?1) AS spaces,
       (SELECT count(*) FROM sync_codes WHERE space_id = ?1) AS codes,
       (SELECT count(*) FROM sync_devices WHERE space_id = ?1) AS devices,
       (SELECT count(*) FROM sync_tickets WHERE sync_device = ?2) AS tickets`,
    room.name,
    entryId,
  );
  return [row.spaces, row.codes, row.devices, row.tickets].map(Number);
}

const recipesOf = ({ store }: Member) =>
  Object.fromEntries(store.getRowIds('recipes').map((id) => [id, getRecipe(store, id)]));

it('leaves nothing in the cloud, and everything on the devices', async () => {
  const one = await addDevice({ fill: fillWith(40, fullRecipe) });
  const two = await addDevice({ code: one.code });
  const away = await addDevice({ code: one.code });
  await untilEqual(one, two, away);
  away.close();
  const [edited = ''] = away.store.getRowIds('recipes');
  updateRecipe(away.store, edited, make('Editada sin conexión'));
  two.store.setCell('recipes', edited, 'photoUri', 'file:///dos.jpg');
  const before = [one, two, away].map(recipesOf);
  expect((await storedBy(one)).tables.buckets).toBeGreaterThan(0);

  expect(await one.deleteSpace()).toEqual({ done: true });
  expect(await rowsOf(one)).toEqual([0, 0, 0, 0]);
  expect(await storedBy(one)).toEqual(EMPTY);
  for (const device of [one, two]) {
    await until(() => expect(device.state).toEqual({ status: 'stopped', reason: 'spaceDeleted' }));
    expect(device.closeCodes).toEqual([CLOSE.space_deleted]);
  }
  // The one that was offline finds out when it comes back.
  await away.open();
  await until(() => expect(away.state).toEqual({ status: 'stopped', reason: 'revoked' }));
  expect([one, two, away].map(recipesOf)).toEqual(before);
  expect([one, two, away].flatMap(({ lost }) => lost)).toEqual([]);

  // What they do afterwards stays with them.
  updateRecipe(two.store, edited, make('Editada después'));
  await pause(300);
  expect(await storedBy(one)).toEqual(EMPTY);
  expect(await one.deleteSpace()).toEqual({ error: 'revoked' });
  expect(await createClient().joinSpace(one.code)).toEqual({ error: 'code_not_found' });
});

it('touches no other space, and takes no strange token', async () => {
  const [mine, other] = [
    await addDevice({ fill: fillWith(3, make) }),
    await addDevice({ fill: fillWith(5, make) }),
  ];
  await untilEqual(mine);
  await untilEqual(other);
  expect(await createClient().deleteSpace('f'.repeat(64))).toEqual({ error: 'revoked' });
  expect(await rowsOf(mine)).toEqual([1, 1, 1, 1]);
  const [rows, stored] = [await rowsOf(other), await storedBy(other)];

  await mine.deleteSpace();
  expect([await rowsOf(other), await storedBy(other)]).toEqual([rows, stored]);
  const second = await addDevice({ code: other.code });
  updateRecipe(other.store, other.store.getRowIds('recipes')[0] ?? '', make('Sigue'));
  await untilEqual(other, second);
  expect(other.closeCodes).toEqual([]);
});

it('ends although every device keeps writing and connecting', async () => {
  const one = await addDevice({ fill: fillWith(60, fullRecipe) });
  const two = await addDevice({ code: one.code });
  const replaced = two.replaceCode; // Asked at the same time.
  const three = await addDevice({ code: one.code, fill: fillWith(60, fullRecipe) });
  const writing = setInterval(() => fillWith(1, make)(two.store), 5);
  const answers = await Promise.all([
    one.deleteSpace(),
    three.deleteSpace(),
    replaced(),
    createClient().joinSpace(one.code),
    addDevice({ code: one.code }).catch(() => undefined),
  ]);
  expect(answers[0]).toEqual({ done: true });
  await pause(500);
  clearInterval(writing);
  await until(async () => {
    expect(await rowsOf(one)).toEqual([0, 0, 0, 0]);
    expect(await storedBy(one)).toEqual(EMPTY);
  });
  expect(three.store.getRowIds('recipes').length).toBeGreaterThanOrEqual(60);
});

it('refuses a ticket that was given before', async () => {
  const one = await addDevice({ fill: fillWith(3, make) });
  await untilEqual(one);
  const { room } = one;
  const answer = await one.askTicket();
  // The room has noted it, and D1 doesn't know yet, as after a stop in the middle.
  await run('CREATE TRIGGER stop BEFORE DELETE ON sync_spaces BEGIN SELECT RAISE(ABORT, 1); END');
  expect(await one.deleteSpace()).toEqual({ error: 'unavailable' });
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'spaceDeleted' }));
  expect(await rowsOf(one)).toEqual([1, 1, 1, 1]);
  expect(await storedBy(one)).toMatchObject({ note: room.name, hasAlarm: true });
  expect('ticket' in answer).toBe(true);

  // Its tickets still work, but lead nowhere, also after the room starts again.
  for (const isRestarted of [false, true]) {
    if (isRestarted)
      await worker.evictDurableObject('SYNC_SPACE', { ...room, webSockets: 'close' });
    const late = await addDevice({ code: one.code, fill: fillWith(2, make) });
    await until(() => expect(late.state).toEqual({ status: 'stopped', reason: 'spaceDeleted' }));
    expect(late.sent.join('')).not.toContain('Receta');
    expect(late.store.getRowIds('recipes')).toHaveLength(2);
  }

  // Nobody asks again: the alarm ends it.
  await run('DROP TRIGGER stop');
  await inspect(`ring/${room.name}`, { method: 'POST' });
  expect(await rowsOf(one)).toEqual([0, 0, 0, 0]);
  expect(await storedBy(one)).toEqual(EMPTY);
  expect(one.state).not.toEqual(SYNCED);
});
