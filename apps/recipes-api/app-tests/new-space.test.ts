import { weighRecord } from '@apps/shared';
import { expect, it } from 'vitest';
import { applyRestore } from '@/lib/backup/apply-restore';
import { readBackup } from '@/lib/backup/read-backup';
import { writeBackup } from '@/lib/backup/write-backup';
import { type AppStore, createAppStore } from '@/store/create-store';
import { deleteMarkedRecipes } from '@/store/deletion-rule';
import { createDeletionKeeper } from '@/store/keep-deletions';
import { mergeChanges } from '@/store/mergeable-content';
import { allCells } from '@/store/mergeable-stamps';
import { moveToRecentlyDeleted, recoverRecipe } from '@/store/recently-deleted';
import { addRecipe, getRecipe, updateRecipe } from '@/store/recipes';
import { createRelay } from '@/store/relay';
import { copyToRelay } from '@/store/relay-copy';
import { CLOSE } from '../src/sync/connections';
import { MAX_ROOM } from '../src/sync/room-limits';
import { SYNCED, until } from './device';
import { fillWith, fullRecipe, recipe } from './recipes';
import { useSpaces } from './spaces';

/** The way out of a full space (decision 0032): each device leaves it and joins a new one with all its data. */

// The random orders create more spaces than a person may in a day.
const { addDevice, untilEqual } = useSpaces({ SYNC_CREATE_IP_LIMIT: 100, SYNC_JOIN_IP_LIMIT: 200 });
type Member = Awaited<ReturnType<typeof addDevice>>;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const make = (title: string) => recipe({ title });

/** Fills another device with all that this one keeps, as leaving a space changes nothing in it. */
function dataOf({ store }: Pick<Member, 'store'>) {
  const content = store.getMergeableContent();
  return (other: AppStore) => {
    other.setMergeableContent(content);
  };
}

async function deleteForGood(store: AppStore, ids: readonly string[]) {
  ids.forEach((id) => moveToRecentlyDeleted(store, id));
  await mergeChanges(store, deleteMarkedRecipes(store, ids));
}

/** Makes a backup file of a device without photos. Returns what restores it on another one. */
async function backUp(store: AppStore) {
  const pieces: Uint8Array[] = [];
  await writeBackup({
    store,
    readPhoto: async () => undefined,
    write: async (piece) => void pieces.push(new Uint8Array(piece)),
    now: Date.now,
  });
  const file = new Uint8Array(Buffer.concat(pieces));
  const reading = await readBackup({
    size: file.length,
    read: async (start, length) => file.slice(start, start + length),
  });
  if (!reading.ok) throw new Error(`Not readable: ${reading.problem}`);
  return (other: AppStore) =>
    applyRestore({
      store: other,
      backup: reading.backup,
      restorePhoto: async () => undefined,
      removePhoto: () => undefined,
      storage: {
        merge: createDeletionKeeper(other).merge,
        save: async () => true,
        whenSaved: (action) => action(),
      },
    });
}

const recipesOf = ({ store }: Pick<Member, 'store'>) =>
  Object.fromEntries(
    store
      .getRowIds('recipes')
      .sort()
      .map((id) => [id, [getRecipe(store, id), store.getCell('recipes', id, 'deletedAt')]]),
  );
const titlesOf = ({ store }: Pick<Member, 'store'>) =>
  store.getRowIds('recipes').map((id) => store.getCell('recipes', id, 'title'));

/** Waits until all of them rest with the same recipes. */
const untilSame = (...members: readonly Member[]) =>
  until(() => {
    for (const member of members) {
      expect(member.state).toEqual(SYNCED);
      expect(recipesOf(member)).toEqual(recipesOf(members[0] ?? member));
    }
  });

/** What a space weighs for its limit, and in which tables something deleted is left. */
async function weigh(code: string) {
  const reader = await addDevice({ code });
  await untilEqual(reader);
  const relay = createRelay();
  copyToRelay(reader.store, relay);
  reader.close();
  const rows = relay.getMergeableRowHashes(
    Object.fromEntries(Object.keys(relay.getMergeableTableHashes()).map((id) => [id, -1])),
  );
  let all = 0;
  const dead = new Set<string>();
  for (const [tableId, table] of Object.entries(allCells(relay, rows))) {
    for (const [rowId, cells] of Object.entries(table ?? {})) {
      const stamps = Object.entries(cells ?? {}).map(
        ([id, [value, time = ''] = [undefined]]) => [id, [time, value] as const] as const,
      );
      all += weighRecord(JSON.stringify([tableId, rowId]), Object.fromEntries(stamps));
      if (stamps.every(([, [, value]]) => value === undefined)) dead.add(tableId);
    }
  }
  return { all, dead };
}

it('gets out of a full space with all its data, on every device', async () => {
  const one = await addDevice({ fill: fillWith(4, make) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  two.close();
  one.close();
  // Years of recipes, many of them deleted, and then more than fit.
  fillWith(830, fullRecipe)(one.store);
  await deleteForGood(one.store, one.store.getRowIds('recipes').slice(4, 434));
  fillWith(260, fullRecipe)(one.store);
  await one.open();
  await until(() => expect(one.state).toEqual({ status: 'stopped', reason: 'spaceFull' }));
  expect(one.closeCodes).toContain(CLOSE.too_large);

  // The other one has a photo and a recipe that the space never got.
  const [known = ''] = two.store.getRowIds('recipes');
  two.store.setCell('recipes', known, 'photoUri', 'file:///dos.jpg');
  addRecipe(two.store, make('Solo en el segundo'));

  const first = await addDevice({ fill: dataOf(one) });
  await until(() => expect(first.state).toEqual(SYNCED));
  const second = await addDevice({ code: first.code, fill: dataOf(two) });
  await until(() => expect(first.store.getRowIds('recipes')).toHaveLength(4 + 400 + 260 + 1));
  await untilEqual(second);
  expect(new Set(second.store.getRowIds('recipes'))).toEqual(
    new Set([...one.store.getRowIds('recipes'), ...two.store.getRowIds('recipes')]),
  );
  expect(second.store.getCell('recipes', known, 'photoUri')).toBe('file:///dos.jpg');
  expect([...first.closeCodes, ...second.closeCodes, ...first.lost, ...second.lost]).toEqual([]);

  const { all, dead } = await weigh(first.code);
  // Of what was deleted, only the recipes themselves, and not their hundreds of lines.
  expect([...dead]).toEqual(['recipes']);
  expect(all).toBeLessThan(MAX_ROOM * 0.8);

  // Opening again uploads nothing of what stays on the device. It downloads nothing
  // either, but only because the space never got any of it (see the next test).
  first.close();
  first.sent.length = 0;
  first.received.length = 0;
  await first.open();
  await until(() => expect(first.state).toEqual(SYNCED));
  expect([...first.sent, ...first.received].join('').length).toBeLessThan(2_000);
});

it('downloads again what the space got before it was deleted for good', async () => {
  const one = await addDevice({ fill: fillWith(40, fullRecipe) });
  await untilEqual(one);
  one.close();
  const marked = one.store.getRowIds('recipes').slice(0, 20);
  marked.forEach((id) => moveToRecentlyDeleted(one.store, id));
  await pause(5);

  const first = await addDevice({ fill: dataOf(one) });
  await until(() => expect(first.state).toEqual(SYNCED));
  // Their 30 days end after the move, and it has the time of the marks.
  await mergeChanges(first.store, deleteMarkedRecipes(first.store, marked));
  await untilEqual(first);
  for (let time = 0; time < 2; time++) {
    first.close();
    [first.sent.length, first.received.length] = [0, 0];
    await first.open();
    await until(() => expect(first.state).toEqual(SYNCED));
    // It doesn't upload those lines, so it finds that the space has them: some 5 KB for each
    // recipe. What is deleted after the move isn't one of them, so this doesn't grow with time.
    const received = first.received.join('').length;
    expect(received).toBeGreaterThan(20 * 3_000);
    expect(received).toBeLessThan(20 * 10_000);
  }
});

it('tells a device that was offline which recipes were deleted, before it uses them', async () => {
  const one = await addDevice({ fill: fillWith(3, make) });
  const late = await addDevice({ code: one.code });
  await untilEqual(one, late);
  late.close();
  const [gone = ''] = one.store.getRowIds('recipes');
  await deleteForGood(one.store, [gone]);
  await untilEqual(one);
  one.close();
  await pause(5);
  updateRecipe(late.store, gone, make('Editada sin conexión'));

  const first = await addDevice({ fill: dataOf(one) });
  await until(() => expect(first.state).toEqual(SYNCED));
  first.close();
  // The one that knows of the deletion isn't there any more.
  const second = await addDevice({ code: first.code, fill: dataOf(late) });
  await until(() => expect(second.state).toEqual(SYNCED));
  expect(second.store.hasRow('recipes', gone)).toBe(false);
  expect(second.lost).toEqual([{ id: gone, title: 'Editada sin conexión' }]);

  await first.open();
  const newest = await addDevice({ code: first.code });
  await untilSame(first, second, newest);
  expect(newest.store.getRowIds('recipes')).toHaveLength(2);
  expect(second.store.getRowIds('recipeSteps')).toHaveLength(4);
});

it('keeps a recipe restored from a backup when the one that deleted it opens', async () => {
  const one = createAppStore();
  fillWith(2, make)(one);
  const restore = await backUp(one);
  await deleteForGood(one, one.getRowIds('recipes').slice(0, 1));
  await pause(5);
  // Its first space.
  const first = await addDevice({ fill: dataOf({ store: one }) });
  await until(() => expect(first.state).toEqual(SYNCED));
  first.close();
  const second = await addDevice({ code: first.code });
  await until(() => expect(second.state).toEqual(SYNCED));
  await restore(second.store);
  expect(titlesOf(second).sort()).toEqual(['Receta 0', 'Receta 1']);
  await untilEqual(second);

  await first.open();
  await untilSame(first, second);
  expect(titlesOf(first).sort()).toEqual(['Receta 0', 'Receta 1']);
  expect(first.store.getRowIds('recipeSteps')).toHaveLength(4);
  expect([...first.lost, ...second.lost]).toEqual([]);
});

it('keeps the steps written where an edit had taken some away', async () => {
  const withSteps = (...steps: string[]) => recipe({ title: 'Sopa', steps });
  const one = await addDevice({ fill: (store) => void addRecipe(store, withSteps('a', 'b', 'c')) });
  const late = await addDevice({ code: one.code });
  await untilEqual(one, late);
  late.close();
  const [soup = ''] = one.store.getRowIds('recipes');
  updateRecipe(one.store, soup, withSteps('solo uno'));
  one.close();
  await pause(5);

  const first = await addDevice({ fill: dataOf(one) });
  await until(() => expect(first.state).toEqual(SYNCED));
  first.close();
  const second = await addDevice({ code: first.code, fill: dataOf(late) });
  await until(() => expect(second.state).toEqual(SYNCED));
  expect(getRecipe(second.store, soup)?.steps).toEqual(['solo uno']);
  updateRecipe(second.store, soup, withSteps('nuevo 1', 'nuevo 2', 'nuevo 3'));
  await untilEqual(second);

  await first.open();
  await untilEqual(first, second);
  for (const { store } of [first, second]) {
    expect(getRecipe(store, soup)?.steps).toEqual(['nuevo 1', 'nuevo 2', 'nuevo 3']);
  }
});

it('loses nothing if the app closes again and again on the way', async () => {
  const one = await addDevice({ fill: fillWith(60, fullRecipe) });
  const two = await addDevice({ code: one.code });
  await untilEqual(one, two);
  [one, two].forEach((device) => device.close());
  await deleteForGood(one.store, one.store.getRowIds('recipes').slice(0, 20));
  addRecipe(two.store, make('Solo en el segundo'));
  await pause(5);

  const first = await addDevice({ fill: dataOf(one) });
  for (const ms of [30, 200]) {
    await pause(ms);
    first.close();
    expect(first.store.getRowIds('recipes')).toHaveLength(40);
    await first.open();
  }
  const second = await addDevice({ code: first.code, fill: dataOf(two) });
  for (const ms of [30, 200]) {
    await pause(ms);
    second.close();
    expect(titlesOf(second)).toContain('Solo en el segundo');
    await second.open();
  }
  await until(() => expect(first.store.getRowIds('recipes')).toHaveLength(41));
  await untilSame(first, second);
  const newest = await addDevice({ code: first.code });
  await untilSame(first, newest);
});

/** The same numbers for the same seed. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7f_ff_ff_ff;
    return state / 0x7f_ff_ff_ff;
  };
}

it.each([1, 2, 3, 4, 5, 6, 7, 8])('gives the same to all in any order (seed %i)', async (seed) => {
  const random = randomFrom(seed);
  const pick = <Item>(items: readonly [Item, ...Item[]]): Item =>
    items[Math.floor(random() * items.length)] ?? items[0];
  const added = new Set<string>();
  const deleted = new Set<string>();
  let last = 0;

  const add = (store: AppStore) => added.add(addRecipe(store, make(`Receta ${last++}`)));
  async function change({ store }: Pick<Member, 'store'>) {
    const [id, ...ids] = store.getRowIds('recipes');
    const what = random();
    if (id === undefined || what < 0.4) {
      add(store);
    } else {
      const one = pick([id, ...ids]);
      if (what < 0.6) {
        const steps = pick([['Uno.'], ['Uno.', 'Dos.', 'Tres.']]);
        updateRecipe(store, one, recipe({ title: `Editada ${last++}`, steps }));
      } else if (what < 0.7) {
        moveToRecentlyDeleted(store, one);
      } else if (what < 0.75) {
        recoverRecipe(store, one);
      } else {
        deleted.add(one);
        await deleteForGood(store, [one]);
      }
    }
    await pause(2);
  }

  const one = await addDevice({
    fill(store) {
      for (let count = 0; count < 6; count++) add(store);
    },
  });
  const two = await addDevice({ code: one.code });
  const three = await addDevice({ code: one.code });
  await untilEqual(one, two, three);
  if (random() < 0.6) three.close();
  for (let step = 0; step < 8; step++) await change(pick([one, two, three]));
  [one, two, three].forEach((device) => device.close());
  for (let step = 0; step < 5; step++) await change(pick([one, two, three]));

  const first = await addDevice({ fill: dataOf(one) });
  const members = [first];
  for (const old of random() < 0.5 ? [two, three] : [three, two]) {
    if (random() < 0.5) await untilSame(first);
    const isAway = random() < 0.4;
    if (isAway) first.close();
    const joined = await addDevice({ code: first.code, fill: dataOf(old) });
    members.push(joined);
    if (random() < 0.3) {
      await pause(random() * 200);
      joined.close();
      await joined.open();
    }
    await change(joined);
    await change(first);
    if (isAway) await first.open();
  }
  const newest = await addDevice({ code: first.code });
  await untilSame(newest, ...members);
  // Nothing is lost but what someone deleted for good, and that never stays.
  const expected = [...added].filter((id) => !deleted.has(id)).sort();
  expect(Object.keys(recipesOf(newest))).toEqual(expected);

  // Nor what is written now, whatever one that is away knows of lines that edits took away.
  const away = pick([first, ...members]);
  away.close();
  await pause(5);
  const steps = ['Nuevo 1.', 'Nuevo 2.', 'Nuevo 3.', 'Nuevo 4.'];
  for (const id of expected) {
    updateRecipe(newest.store, id, recipe({ title: `Final ${id}`, steps }));
  }
  await until(() => expect(newest.state).toEqual(SYNCED));
  await away.open();
  await untilSame(newest, ...members);
  for (const id of expected.filter(
    (one) => newest.store.getCell('recipes', one, 'deletedAt') === null,
  )) {
    expect(getRecipe(newest.store, id)?.steps).toEqual(steps);
  }
});
