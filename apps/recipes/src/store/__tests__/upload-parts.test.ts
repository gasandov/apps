import { countNested } from '@apps/shared';

import { checkDeletions } from '../deletion-rule';
import { addExtraItem } from '../grocery';
import { addDish } from '../menus';
import { photoSent } from '../recipe-photos';
import {
  addRecipe,
  deleteRecipe,
  listRecipeIds,
  type RecipeInput,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { createRelay, type Relay } from '../relay';
import { addSampleRecipes } from '../sample-recipes';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { copyPartToRelay, PART_SIZE } from '../upload-parts';
import { orphansIn, pastaInput, randomFrom } from './helpers';
import {
  addPrivateData,
  createRandomPerson,
  deps,
  type Device,
  expectEqualContent,
  expectNothingPrivate,
  finishDeletions,
  newDevice,
  newServer,
  now,
  PRIVATE,
  reopen,
  resetClock,
  seenOn,
  setTime,
  WEEK,
  SPACE,
} from './sync-helpers';

beforeEach(resetClock);

/** Remembers the messages TinyBase would send for each change of a relay, as text. */
function recordMessages(relay: Relay): string[] {
  const messages: string[] = [];
  relay.addDidFinishTransactionListener(() => {
    const changes = relay.getTransactionMergeableChanges();
    messages.push(`\n${JSON.stringify(['0123456789abcdef.0123', 3, changes])}`);
  });
  return messages;
}

function copyAllParts({ store, relay }: Device, size: number) {
  const parts = [];
  do {
    parts.push(copyPartToRelay(store, relay, { size }));
  } while (!parts.at(-1)?.done);
  return parts;
}

const longRecipe = (steps: number, text = 'Pica la cebolla. '.repeat(10)): RecipeInput =>
  pastaInput({ steps: Array.from({ length: steps }, (_step, index) => `${index} ${text}`) });

function addMany(device: Device, count: number, input = longRecipe(4)): string[] {
  return Array.from({ length: count }, () => addRecipe(device.store, input, deps));
}

/** What a whole copy of the device has. */
function wholeCopy({ store }: Device): Relay {
  const relay = createRelay(undefined, SPACE);
  copyToRelay(store, relay);
  return relay;
}

describe('an upload in parts', () => {
  it('sends the same as a whole copy, each part below the size, with every recipe in one', () => {
    const device = newDevice();
    const ids = addMany(device, 30);
    ids.slice(0, 5).forEach((id) => toggleFavorite(device.store, id, deps));
    const placement = { day: 1, meal: 'dinner', course: 'Sopa', servings: 2, days: 2 } as const;
    addDish(device.store, { ...placement, weekStart: WEEK, recipeId: ids[3] ?? '' }, deps);
    addExtraItem(device.store, WEEK, { name: 'servilletas' }, deps);
    device.store.setValue('showDinner', true);
    addPrivateData(device, ids[0] ?? '');
    const messages = recordMessages(device.relay);
    const incomplete: string[] = [];
    device.relay.addDidFinishTransactionListener(() => {
      const steps = Object.values(device.relay.getTable('recipeSteps'));
      incomplete.push(
        ...device.relay
          .getRowIds('recipes')
          .filter((id) => steps.filter(({ recipeId }) => recipeId === id).length !== 4),
        ...orphansIn(device.store).filter((id) => !device.store.hasRow('recipes', id)),
      );
    });
    const parts = copyAllParts(device, 20_000);
    expect(messages.length).toBeGreaterThan(3);
    expect(Math.max(...messages.map((message) => message.length))).toBeLessThanOrEqual(20_000);
    expect(incomplete).toEqual([]);
    expectEqualContent(device.relay, wholeCopy(device));
    expectNothingPrivate(device.relay);
    const left = parts.map(({ recipesLeft }) => recipesLeft);
    expect(left).toEqual([...left].sort((a, b) => b - a));
    expect(left.at(-1)).toBe(0);
    // Once more: nothing to do.
    const before = messages.length;
    expect(copyPartToRelay(device.store, device.relay)).toEqual({
      done: true,
      size: 0,
      recipesLeft: 0,
      heldUntil: undefined,
    });
    expect(messages).toHaveLength(before);
  });

  it('is a single part when it all fits', () => {
    const device = newDevice();
    addMany(device, 30);
    expect(copyAllParts(device, PART_SIZE)).toHaveLength(1);
  });

  it('also counts objects and arrays, those in texts included, as the room does', () => {
    const device = newDevice();
    addMany(device, 20, longRecipe(4, '[{'.repeat(200)));
    const messages = recordMessages(device.relay);
    copyAllParts(device, 40_000);
    // The room takes 100,000 of them in 2,000,000 characters: one for every 20.
    expect(Math.max(...messages.map(countNested))).toBeLessThanOrEqual(40_000 / 20);
    expectEqualContent(device.relay, wholeCopy(device));
  });

  it('cuts a recipe larger than a part between its rows, and sends the recipe itself last', () => {
    const device = newDevice();
    addMany(device, 2);
    const large = addRecipe(device.store, longRecipe(60), deps);
    const messages = recordMessages(device.relay);
    let steps = 0;
    device.relay.addRowListener('recipes', large, () => {
      const rows = Object.values(device.relay.getTable('recipeSteps'));
      steps = rows.filter(({ recipeId }) => recipeId === large).length;
    });
    copyAllParts(device, 4_000);
    expect(messages.length).toBeGreaterThan(4);
    expect(Math.max(...messages.map((message) => message.length))).toBeLessThanOrEqual(4_000);
    expect(steps).toBe(60);
    expectEqualContent(device.relay, wholeCopy(device));
  });

  it('sends a row larger than a part by itself', () => {
    const device = newDevice();
    addRecipe(device.store, pastaInput({ steps: ['a', 'x'.repeat(9_000), 'b'] }), deps);
    const messages = recordMessages(device.relay);
    copyAllParts(device, 2_000);
    expect(messages.filter((message) => message.length > 2_000)).toHaveLength(1);
    expect(Math.max(...messages.map((message) => message.length))).toBeLessThan(9_700);
    expectEqualContent(device.relay, wholeCopy(device));
  });

  it('goes on with another relay and smaller parts after one was refused', () => {
    const device = newDevice();
    addMany(device, 30);
    const server = newServer();
    copyPartToRelay(device.store, device.relay, { size: 20_000 });
    device.relay.merge(server);
    // The room refuses this one, which never leaves the relay.
    copyPartToRelay(device.store, device.relay, { size: 20_000 });
    device.relay = createRelay(undefined, SPACE);
    device.relay.merge(server);
    const arrived = device.relay.getRowCount('recipes');
    expect(arrived).toBeGreaterThan(0);
    const messages = recordMessages(device.relay);
    copyAllParts(device, 10_000);
    expect(Math.max(...messages.map((message) => message.length))).toBeLessThanOrEqual(10_000);
    device.relay.merge(server);
    expectEqualContent(server, wholeCopy(device));
  });

  it('takes edits and deletions made between parts', () => {
    const device = newDevice();
    const ids = addMany(device, 30);
    copyPartToRelay(device.store, device.relay, { size: 20_000 });
    const [first = '', last = ''] = [ids[0], ids.at(-1)];
    updateRecipe(device.store, first, pastaInput({ title: 'Editada', steps: [] }), deps);
    deleteRecipe(device.store, last);
    const added = addRecipe(device.store, pastaInput(), deps);
    copyAllParts(device, 20_000);
    expectEqualContent(device.relay, wholeCopy(device));
    expect(device.relay.getCell('recipes', first, 'title')).toBe('Editada');
    expect(device.relay.hasRow('recipes', added)).toBe(true);
    expect([...checkDeletions(device.relay).checked.deletedRecipes.keys()]).toEqual([last]);
  });

  it('ends when the relay has newer things than the device', () => {
    const [a, b] = [newDevice(), newDevice()];
    const id = addRecipe(a.store, pastaInput(), deps);
    copyToRelay(a.store, a.relay);
    copyFromRelay(a.relay, b.store);
    updateRecipe(b.store, id, pastaInput({ title: 'Más nueva' }), deps);
    copyToRelay(b.store, a.relay);
    expect(copyPartToRelay(a.store, a.relay, { size: 1 }).done).toBe(true);
    expect(a.relay.getCell('recipes', id, 'title')).toBe('Más nueva');
  });

  it('leaves out changes from too far ahead, says so, and still ends', () => {
    const device = newDevice();
    addMany(device, 3);
    const realTime = now();
    setTime(realTime + 600_000);
    addMany(device, 3);
    const parts = [];
    do {
      parts.push(copyPartToRelay(device.store, device.relay, { size: 3_000, now: realTime }));
    } while (!parts.at(-1)?.done && parts.length < 50);
    expect(parts.at(-1)).toMatchObject({ done: true, heldUntil: expect.any(Number) });
    expect(device.relay.getRowCount('recipes')).toBe(3);
    const heldUntil = parts.at(-1)?.heldUntil ?? 0;
    copyPartToRelay(device.store, device.relay, { now: heldUntil + 60_000 });
    expect(device.relay.getRowCount('recipes')).toBe(6);
  });
});

describe('random uploads in parts from two devices', () => {
  const seeds = Array.from({ length: 12 }, (_seed, index) => index + 1);

  const failures = { refused: 0, closed: 0 };

  it.each(seeds)('end equal, and no part looks like a deletion (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const person = createRandomPerson(random);
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    [a, b].forEach(({ store }) => addSampleRecipes(store));
    /** Each step may be the last one before the connection fails. */
    async function upload(device: Device) {
      for (let done = false; !done;) {
        device.relay.merge(server);
        finishDeletions(device.relay);
        copyFromRelay(device.relay, device.store);
        finishDeletions(device.store);
        const size = 700 + random(random(2) === 0 ? 3_000 : 40_000);
        ({ done } = copyPartToRelay(device.store, device.relay, { size }));
        if (random(12) === 0) {
          device.relay = createRelay(undefined, SPACE);
          failures.refused++;
          done = false;
          continue;
        }
        finishDeletions(device.relay);
        device.relay.merge(server);
        const deleted = checkDeletions(server).checked.deletedRecipes;
        expect([...deleted.keys()].filter((id) => !person.deletedRecipes.has(id))).toEqual([]);
        expectNothingPrivate(server);
        if (random(4) === 0) {
          person.act(random(2) === 0 ? a : b);
        }
        if (random(15) === 0) {
          await reopen(device);
          failures.closed++;
          return;
        }
      }
    }

    for (let round = 0; round < 5; round++) {
      for (let count = 0; count < 20; count++) {
        person.act(random(2) === 0 ? a : b);
      }
      for (const device of random(2) === 0 ? [a, b] : [b, a]) {
        await upload(device);
      }
    }
    // Everyone catches up, still in parts.
    for (const device of [a, b, a, b]) {
      copyAllParts(device, 5_000);
      device.relay.merge(server);
      finishDeletions(device.relay);
      device.relay.merge(server);
      copyFromRelay(device.relay, device.store);
      finishDeletions(device.store);
    }
    expectEqualContent(a.relay, b.relay, server, wholeCopy(a), wholeCopy(b));
    expect(seenOn(a)).toEqual(seenOn(b));
    expect(orphansIn(a.store)).toEqual([]);
    expect(listRecipeIds(a.store).filter((id) => person.deletedRecipes.has(id))).toEqual([]);
    expect(JSON.stringify(server.getMergeableContent())).not.toContain(PRIVATE);
  });

  it('failed at times', () => {
    expect(failures.refused).toBeGreaterThan(5);
    expect(failures.closed).toBeGreaterThan(5);
  });
});

describe('the photos', () => {
  const photo = ({ store }: Device, photoId: string, recipeId: string) =>
    photoSent(store, { photoId, recipeId, pickedAt: now() }, SPACE, now());
  const tablesIn = (message: string) =>
    ['recipes', 'recipeSteps', 'recipePhotos', 'pantryStaples'].filter((id) =>
      message.includes(`"${id}"`),
    );

  it('go after everything else, and never in the same message', () => {
    const device = newDevice();
    const [first = '', second = ''] = addMany(device, 2);
    photo(device, 'one', first);
    photo(device, 'two', second);
    device.store.setValue('pantryStaples', 'sal');
    const messages = recordMessages(device.relay);
    const parts = copyAllParts(device, PART_SIZE);
    expect(messages.map(tablesIn)).toEqual([
      ['recipes', 'recipeSteps', 'pantryStaples'],
      ['recipePhotos'],
    ]);
    expect(parts.map(({ done, recipesLeft }) => [done, recipesLeft])).toEqual([
      [false, 0],
      [true, 0],
    ]);
    expectEqualContent(device.relay, wholeCopy(device));
  });

  it('go alone, in as many parts as they need, and later wait for what else changed', () => {
    const device = newDevice();
    const [id = ''] = addMany(device, 1);
    copyAllParts(device, PART_SIZE);
    for (let index = 0; index < 30; index++) photo(device, `photo ${index}`, id);
    updateRecipe(device.store, id, longRecipe(2), deps);
    const messages = recordMessages(device.relay);
    const parts = copyAllParts(device, 2_000);
    expect(messages.length).toBeGreaterThan(3);
    expect(messages.findIndex((message) => tablesIn(message).includes('recipePhotos'))).toBe(
      messages.findLastIndex((message) => tablesIn(message).includes('recipes')) + 1,
    );
    expect(
      messages.filter((message) => tablesIn(message).length > 1).flatMap(tablesIn),
    ).not.toContain('recipePhotos');
    expect(parts.map(({ size }) => size > 2_000)).not.toContain(true);
    expectEqualContent(device.relay, wholeCopy(device));
  });
  it('wait for the list of what is always at home, if it does not fit with the recipes', () => {
    const device = newDevice();
    const [id = ''] = addMany(device, 1);
    photo(device, 'one', id);
    device.store.setValue('pantryStaples', 'sal '.repeat(2_000));
    const messages = recordMessages(device.relay);
    const parts = copyAllParts(device, 9_000);
    expect(messages.map(tablesIn)).toEqual([
      ['recipes', 'recipeSteps'],
      ['pantryStaples'],
      ['recipePhotos'],
    ]);
    expect(parts.map(({ done }) => done)).toEqual([false, false, true]);
    expectEqualContent(device.relay, wholeCopy(device));
  });
});
