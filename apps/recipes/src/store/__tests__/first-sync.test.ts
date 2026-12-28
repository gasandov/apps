import { SYNC_PING } from '@apps/shared';

import { timeOf } from '../change-times';
import { createAppStore } from '../create-store';
import { checkDeletions, hasMarker } from '../deletion-rule';
import { endFirstSync, readServerHashes, restoreSamples } from '../first-sync';
import { allCells, applyStamped, type Cells, mapIds, type StampedStore } from '../mergeable-stamps';
import { moveToRecentlyDeleted } from '../recently-deleted';
import {
  addRecipe,
  deleteRecipe,
  getRecipe,
  isFavorite,
  listRecipeIds,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { createFirstRelay, createRelay, type Relay } from '../relay';
import { addSampleRecipes } from '../sample-recipes';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { copyPartToRelay } from '../upload-parts';
import { orphansIn, pastaInput, randomFrom, SAMPLE_IDS } from './helpers';
import {
  createRandomPerson,
  deps,
  type Device,
  expectEqualContent,
  finishDeletions,
  finishFirstDownload,
  newDevice,
  newServer,
  now,
  reopen,
  resetClock,
  seenOn,
  setTime,
} from './sync-helpers';

const [PASTA, RED_RICE, RICE_PUDDING] = SAMPLE_IDS;

beforeEach(resetClock);

function withSamples(): Device {
  const device = newDevice();
  addSampleRecipes(device.store);
  return device;
}

/** Copies both ways and exchanges with the server, as on any later sync. */
function sync(server: Relay, { store, relay }: Device) {
  relay.merge(server);
  finishDeletions(relay);
  copyFromRelay(relay, store);
  finishDeletions(store);
  while (!copyPartToRelay(store, relay, { size: 5_000 }).done) {
    relay.merge(server);
  }
  finishDeletions(relay);
  relay.merge(server);
}

/** Connects a new device: it downloads, restores samples, and then syncs. */
async function firstSync(server: Relay, device: Device) {
  device.relay = createFirstRelay();
  device.relay.merge(server);
  const hashes = server.getMergeableContentHashes();
  expect(await finishFirstDownload(device.store, device.relay, hashes)).toBe(true);
  sync(server, device);
}

/** A device whose samples are in a space already. */
async function spaceWithSamples() {
  const [old, server] = [withSamples(), newServer()];
  await firstSync(server, old);
  return { old, server };
}

describe('samples deleted before the first sync', () => {
  it('stay on the other devices as they are there, and come back here', async () => {
    const { old, server } = await spaceWithSamples();
    const fresh = withSamples();
    toggleFavorite(fresh.store, PASTA, deps);
    deleteRecipe(fresh.store, PASTA);
    deleteRecipe(fresh.store, RICE_PUDDING);
    updateRecipe(old.store, PASTA, pastaInput({ title: 'Mi pasta', photoUri: 'photo:1' }), deps);
    toggleFavorite(old.store, PASTA, deps);
    sync(server, old);

    await firstSync(server, fresh);
    sync(server, old);
    for (const device of [old, fresh]) {
      expect(listRecipeIds(device.store).sort()).toEqual([...SAMPLE_IDS].sort());
      expect(getRecipe(device.store, PASTA)).toMatchObject({
        title: 'Mi pasta',
        ingredients: pastaInput().ingredients,
        steps: pastaInput().steps,
      });
      expect(isFavorite(device.store, PASTA)).toBe(true);
    }
    expect(seenOn(old)).toEqual(seenOn(fresh));
    expect(getRecipe(old.store, PASTA)?.photoUri).toBe('photo:1');
    expectEqualContent(old.relay, fresh.relay, server);
    await reopen(fresh);
    expect(listRecipeIds(fresh.store)).toHaveLength(3);
  });

  it('come back if they were only recently deleted', async () => {
    const { old, server } = await spaceWithSamples();
    const fresh = withSamples();
    moveToRecentlyDeleted(fresh.store, PASTA, now);
    await firstSync(server, fresh);
    sync(server, old);
    expect(listRecipeIds(fresh.store)).toHaveLength(3);
    expect(listRecipeIds(old.store)).toHaveLength(3);
    // Only on the first sync: from now on it is like any other.
    moveToRecentlyDeleted(fresh.store, PASTA, now);
    sync(server, fresh);
    sync(server, old);
    expect(listRecipeIds(old.store)).toHaveLength(2);
  });

  it('stay deleted if they were recently deleted there', async () => {
    const { old, server } = await spaceWithSamples();
    moveToRecentlyDeleted(old.store, PASTA, now);
    sync(server, old);
    const fresh = withSamples();
    moveToRecentlyDeleted(fresh.store, PASTA, now);
    await firstSync(server, fresh);
    expect(listRecipeIds(fresh.store)).toHaveLength(2);
    expect(fresh.store.hasRow('recipes', PASTA)).toBe(true);
  });

  it('come back whole where they were deleted for good, from an app without that date', async () => {
    const { old, server } = await spaceWithSamples();
    const other = newDevice();
    await firstSync(server, other);
    deleteRecipe(other.store, PASTA);
    // The older app brings it back: every cell but the one that it doesn't know.
    const { recipes = {} } = allCells(old.store, { recipes: { [PASTA]: true } });
    const back = mapIds(recipes[PASTA] ?? {}, ([value], cellId): Cells[string] | undefined =>
      cellId === 'deletedAt' ? undefined : [value, timeOf(now())],
    );
    const relay = createRelay();
    applyStamped(relay, { recipes: { [PASTA]: back } });
    copyFromRelay(relay, other.store);
    finishDeletions(other.store);
    await reopen(other);
    expect(getRecipe(other.store, PASTA)?.title).toBe(getRecipe(old.store, PASTA)?.title);
  });

  it('stay deleted if they are deleted there too, or nobody has them', async () => {
    const { old, server } = await spaceWithSamples();
    deleteRecipe(old.store, PASTA);
    sync(server, old);
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    await firstSync(server, fresh);
    expect(listRecipeIds(fresh.store).sort()).toEqual([RED_RICE, RICE_PUDDING].sort());

    const [alone, emptyServer] = [withSamples(), newServer()];
    deleteRecipe(alone.store, RED_RICE);
    await firstSync(emptyServer, alone);
    expect(emptyServer.getRowIds('recipes').sort()).toEqual([PASTA, RICE_PUDDING].sort());
  });

  it('are the only ones that come back, and only on the first sync', async () => {
    const { old, server } = await spaceWithSamples();
    const own = addRecipe(old.store, pastaInput(), deps);
    sync(server, old);
    const fresh = withSamples();
    await firstSync(server, fresh);
    deleteRecipe(fresh.store, own);
    deleteRecipe(fresh.store, PASTA);
    sync(server, fresh);
    sync(server, old);
    expect(listRecipeIds(old.store).sort()).toEqual([RED_RICE, RICE_PUDDING].sort());

    // Its own recipe stays deleted, even if it joins the space again as new.
    const left = addRecipe(old.store, pastaInput(), deps);
    sync(server, old);
    sync(server, fresh);
    deleteRecipe(fresh.store, left);
    await firstSync(server, fresh);
    expect(fresh.store.hasRow('recipes', left)).toBe(false);
    expect(server.hasRow('recipes', left)).toBe(false);
  });

  it('change only the times of what was deleted, and lose to a later change made elsewhere', async () => {
    const { old, server } = await spaceWithSamples();
    const third = withSamples();
    await firstSync(server, third);
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    // Not sent yet when the new device connects.
    updateRecipe(third.store, PASTA, pastaInput({ title: 'De otro' }), deps);
    const timesOf = (id: string) =>
      JSON.stringify(server.getMergeableContent()[0][0].recipes?.[0][id]);
    const before = timesOf(RED_RICE);
    await firstSync(server, fresh);
    expect(timesOf(RED_RICE)).toBe(before);
    [third, fresh, old].forEach((device) => sync(server, device));
    for (const device of [old, fresh, third]) {
      expect(getRecipe(device.store, PASTA)?.title).toBe('De otro');
    }
  });

  it('come back whole on a device that also deleted its photo, now and after reopening', async () => {
    const { old, server } = await spaceWithSamples();
    // Deleted on the old device first: the return is newer, so there it comes back too.
    old.store.setCell('recipes', PASTA, 'photoUri', 'photo:1');
    deleteRecipe(old.store, PASTA);
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    await firstSync(server, fresh);
    sync(server, old);
    const untouched = getRecipe(withSamples().store, PASTA);
    for (const device of [old, fresh]) {
      expect(getRecipe(device.store, PASTA)).toEqual(untouched);
      await reopen(device);
      expect(getRecipe(device.store, PASTA)).toEqual(untouched);
    }
  });

  it('come back even if the clock was ahead when they were deleted', async () => {
    const { old, server } = await spaceWithSamples();
    setTime(Date.now() + 86_400_000);
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    resetClock();
    await firstSync(server, fresh);
    expect(fresh.store.hasRow('recipes', PASTA)).toBe(true);
    // The deletion and the return wait for their time together.
    const later = Date.now() + 2 * 86_400_000;
    copyToRelay(fresh.store, fresh.relay, later);
    finishDeletions(fresh.relay);
    expect(getRecipe(old.store, PASTA)).toBeDefined();
    expect(fresh.relay.hasCell('recipes', PASTA, 'createdAt')).toBe(true);
  });
});

describe('a sample brought back and deleted at the same time', () => {
  /** Three devices: one brings the sample back while the other two changed it offline. */
  async function threeDevices(
    offline: (old: Device) => void,
    edited: Parameters<typeof pastaInput>[0],
  ) {
    const { old, server } = await spaceWithSamples();
    const [third, fresh] = [withSamples(), withSamples()];
    await firstSync(server, third);
    offline(old);
    deleteRecipe(fresh.store, PASTA);
    updateRecipe(third.store, PASTA, pastaInput(edited), deps);
    sync(server, third);
    // The new device closes after bringing it back, before it uploads.
    fresh.relay = createFirstRelay();
    fresh.relay.merge(server);
    await finishFirstDownload(fresh.store, fresh.relay, server.getMergeableContentHashes());
    copyFromRelay(fresh.relay, fresh.store);
    await reopen(fresh);
    const devices = [old, third, fresh];
    [old, third, fresh, old, third, fresh, old].forEach((device) => sync(server, device));
    for (const device of devices) {
      expect(seenOn(device)).toEqual(seenOn(old));
      await reopen(device);
      expect(seenOn(device)).toEqual(seenOn(old));
      expect(orphansIn(device.store)).toEqual([]);
    }
    return old.store;
  }

  it('is deleted, never left without its title', async () => {
    const store = await threeDevices((old) => deleteRecipe(old.store, PASTA), { title: 'Mía' });
    expect(store.hasRow('recipes', PASTA)).toBe(false);
  });

  it('loses a line that was taken out, never leaves it without its name', async () => {
    const [first] = pastaInput().ingredients;
    const store = await threeDevices(
      (old) =>
        updateRecipe(old.store, PASTA, pastaInput({ ingredients: first ? [first] : [] }), deps),
      { title: 'Mía' },
    );
    expect(getRecipe(store, PASTA)).toMatchObject({ title: 'Mía', ingredients: [first] });
  });

  it('comes back if an edit from the relay was already on top of the deletion', async () => {
    const { old, server } = await spaceWithSamples();
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    updateRecipe(old.store, PASTA, pastaInput({ title: 'Mi pasta' }), deps);
    sync(server, old);
    fresh.relay = createFirstRelay();
    fresh.relay.merge(server);
    copyFromRelay(fresh.relay, fresh.store);
    await finishFirstDownload(fresh.store, fresh.relay, server.getMergeableContentHashes());
    [fresh, old].forEach((device) => sync(server, device));
    for (const device of [old, fresh]) {
      expect(getRecipe(device.store, PASTA)).toMatchObject({ title: 'Mi pasta' });
      expect(getRecipe(device.store, PASTA)?.steps).toEqual(pastaInput().steps);
    }
  });

  it.each([
    ['at once', false],
    ['after the relay was copied here and the rule ran', true],
  ])('keeps an edit that a third device has not sent, if it comes back %s', async (_, isLate) => {
    const { old, server } = await spaceWithSamples();
    const [third, fresh] = [withSamples(), withSamples()];
    await firstSync(server, third);
    deleteRecipe(fresh.store, PASTA);
    third.store.setCell('recipes', PASTA, 'notes', 'Nota sin enviar');
    // Newer than the note, so what the rule deletes on top of it is newer too.
    old.store.setCell('recipes', PASTA, 'title', 'Mi pasta');
    sync(server, old);
    if (isLate) {
      fresh.relay = createFirstRelay();
      fresh.relay.merge(server);
      copyFromRelay(fresh.relay, fresh.store);
      finishDeletions(fresh.store);
      expect(fresh.store.hasRow('recipes', PASTA)).toBe(false);
    }
    await firstSync(server, fresh);
    [third, old, fresh, third, old, fresh].forEach((device) => sync(server, device));
    for (const device of [old, third, fresh]) {
      expect(getRecipe(device.store, PASTA)).toMatchObject({
        title: 'Mi pasta',
        notes: 'Nota sin enviar',
      });
      expect(checkDeletions(device.store).changes).toEqual({});
      expect(seenOn(device)).toEqual(seenOn(old));
    }
  });

  it('comes back in one change, so that no save has half of it', async () => {
    const { server } = await spaceWithSamples();
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    fresh.relay = createFirstRelay();
    fresh.relay.merge(server);
    let changes = 0;
    fresh.store.addDidFinishTransactionListener(() => changes++);
    await finishFirstDownload(fresh.store, fresh.relay, server.getMergeableContentHashes());
    expect(changes).toBe(1);
  });
});

describe('a first download that did not finish', () => {
  it('lets nothing be uploaded, whatever the caller does', async () => {
    const { server } = await spaceWithSamples();
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    const before = fresh.store.getMergeableContent();
    fresh.relay = createFirstRelay();
    const { store, relay } = fresh;
    const refused = 'before endFirstSync';
    expect(() => copyToRelay(store, relay)).toThrow(refused);
    expect(() => copyPartToRelay(store, relay)).toThrow(refused);
    // Only part of the content came.
    const [[tables]] = server.getMergeableTableDiff({});
    const some = Object.entries(tables).filter(([tableId]) => tableId === 'recipes');
    relay.applyMergeableChanges([[Object.fromEntries(some)], [{}], 1]);
    expect(await finishFirstDownload(store, relay, server.getMergeableContentHashes())).toBe(false);
    expect(() => copyToRelay(store, relay)).toThrow(refused);
    expect(store.getMergeableContent()).toEqual(before);
    // Copying what came down is allowed, and it can still finish.
    copyFromRelay(relay, store);
    relay.merge(server);
    expect(await finishFirstDownload(store, relay, server.getMergeableContentHashes())).toBe(true);
    copyToRelay(store, relay);
    expect(relay.hasRow('recipes', PASTA)).toBe(true);
  });

  it('starts again if one more deleted sample arrives while it restores the others', async () => {
    const [old, fresh, server] = [withSamples(), withSamples(), newServer()];
    // The old device is still uploading: only some of its samples are in the space.
    while (server.getRowIds('recipes').length === 0) {
      copyPartToRelay(old.store, server, { size: 700 });
    }
    expect(server.getRowIds('recipes').length).toBeLessThan(3);
    SAMPLE_IDS.forEach((id) => deleteRecipe(fresh.store, id));
    fresh.relay = createFirstRelay();
    fresh.relay.merge(server);
    const finish = () =>
      finishFirstDownload(fresh.store, fresh.relay, server.getMergeableContentHashes());

    const finishing = finish();
    copyToRelay(old.store, server);
    fresh.relay.merge(server);
    expect(await finishing).toBe(false);
    expect(() => copyToRelay(fresh.store, fresh.relay)).toThrow('before endFirstSync');
    expect(await finish()).toBe(true);
    sync(server, fresh);
    sync(server, old);
    expect(listRecipeIds(old.store).sort()).toEqual([...SAMPLE_IDS].sort());
    expect(seenOn(fresh)).toEqual(seenOn(old));
  });

  it('allows nothing if noting its end fails, and then can end again', async () => {
    const { server } = await spaceWithSamples();
    const { store } = withSamples();
    const relay = createFirstRelay();
    relay.merge(server);
    expect(await restoreSamples(store, relay, server.getMergeableContentHashes())).toBe(true);
    const upload = () => copyToRelay(store, relay);
    expect(upload).toThrow('before endFirstSync');
    const fail = () => {
      throw new Error('Not noted');
    };
    expect(() => endFirstSync(store, relay, fail)).toThrow('Not noted');
    expect(upload).toThrow('before endFirstSync');
    expect(endFirstSync(store, relay)).toBe(true);
    expect(upload).not.toThrow();
  });

  it('can be repeated after closing the app at any step', async () => {
    for (const step of ['downloaded', 'restored', 'first part'] as const) {
      const { old, server } = await spaceWithSamples();
      const fresh = withSamples();
      deleteRecipe(fresh.store, RED_RICE);
      fresh.relay = createFirstRelay();
      fresh.relay.merge(server);
      if (step !== 'downloaded') {
        await finishFirstDownload(fresh.store, fresh.relay, server.getMergeableContentHashes());
      }
      if (step === 'first part') {
        copyPartToRelay(fresh.store, fresh.relay, { size: 700 });
        fresh.relay.merge(server);
      }
      await reopen(fresh);
      await firstSync(server, fresh);
      sync(server, old);
      expect(listRecipeIds(old.store).sort()).toEqual([...SAMPLE_IDS].sort());
      expect(seenOn(fresh)).toEqual(seenOn(old));
    }
  });
});

it('is not needed by a relay for later syncs', () => {
  const store = createAppStore(undefined, now);
  expect(() => copyToRelay(store, createRelay())).not.toThrow();
});

describe('the hashes of the server', () => {
  it('are read from its answers and announcements, those of an empty space included', () => {
    expect(readServerHashes('~id.x', 0, [1, 2])).toEqual([1, 2]);
    expect(readServerHashes('~id', 2, [1, 2])).toEqual([1, 2]);
    expect(readServerHashes(null, 2, [0, 0])).toEqual([0, 0]);
    expect(readServerHashes('~id.x', 0, [0, 0])).toEqual([0, 0]);
  });

  it('are not in the answer to a ping, whenever it comes', () => {
    const [id, message, body] = JSON.parse(SYNC_PING.reply.slice(SYNC_PING.reply.indexOf('\n')));
    expect(body).toEqual([0, 0]);
    expect(readServerHashes(id, message, body)).toBeUndefined();
  });

  it.each([
    ['changes', 3, [[{}], [{}], 1]],
    ['a question', 1, ''],
    ['differing tables', 0, [[{}], {}]],
    ['something longer', 0, [1, 2, 3]],
    ['nothing', 0, undefined],
  ])('are not in %s', (_name, message, body) => {
    expect(readServerHashes('~id', message, body)).toBeUndefined();
  });
});

describe('random first syncs', () => {
  const seeds = Array.from({ length: 20 }, (_seed, index) => index + 1);

  it.each(seeds)('keep every sample that the space has (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const [old, fresh, server] = [withSamples(), withSamples(), newServer()];
    const [oldPerson, freshPerson] = [createRandomPerson(random), createRandomPerson(random)];
    for (let count = 0; count < 25; count++) {
      oldPerson.act(old);
      freshPerson.act(fresh);
    }
    await firstSync(server, old);
    // Those recently deleted in the space stay so, and any other one shows in both.
    const samples = server
      .getRowIds('recipes')
      .filter((id) => id.startsWith('sample-') && !server.getCell('recipes', id, 'deletedAt'));
    // Unless this device recovered one later.
    const markTime = (store: StampedStore, id: string) =>
      allCells(store, { recipes: { [id]: true } }).recipes?.[id]?.deletedAt?.[1] ?? '';
    const recovered = listRecipeIds(fresh.store).filter(
      (id) =>
        id.startsWith('sample-') &&
        hasMarker(server, 'recipes', id) &&
        markTime(fresh.store, id) > markTime(server, id),
    );
    await firstSync(server, fresh);
    sync(server, old);
    const after = listRecipeIds(old.store).filter((id) => id.startsWith('sample-'));
    expect(after.sort()).toEqual([...new Set([...samples, ...recovered])].sort());
    expect(seenOn(old)).toEqual(seenOn(fresh));
    expect(orphansIn(old.store)).toEqual([]);
    expectEqualContent(old.relay, fresh.relay, server);
  });
});

describe('random first syncs of three devices, cut off at any step', () => {
  /** Rows that show something other than what they hold, or show no name. */
  function brokenIn({ store }: Device): string[] {
    const { recipes = {}, recipeIngredients = {}, recipeSteps = {} } = store.getTables();
    return [
      ...Object.entries(recipes).filter(([, { title, createdAt }]) => !title || !createdAt),
      ...Object.entries(recipeIngredients).filter(([, { ingredientName }]) => !ingredientName),
      ...Object.entries(recipeSteps).filter(([, { text }]) => !text),
    ].map(([id]) => id);
  }

  // Without the rule for samples in `deletion-rule.ts`, 68 ends with lines without a name.
  it.each([3, 21, 68, 90])('end equal and whole (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const server = newServer();
    const people = Array.from({ length: 3 }, () => ({
      device: newDevice(),
      person: createRandomPerson(random),
      joined: false,
    }));
    people.forEach(({ device }) => addSampleRecipes(device.store));

    async function syncOnce(who: (typeof people)[number], isCut: () => boolean) {
      const { device, person } = who;
      if (!who.joined) {
        device.relay = createFirstRelay();
        device.relay.merge(server);
        const hashes = server.getMergeableContentHashes();
        if (isCut()) {
          return reopen(device);
        }
        expect(await finishFirstDownload(device.store, device.relay, hashes)).toBe(true);
        if (isCut()) {
          return reopen(device);
        }
        who.joined = true;
      } else {
        if (random(3) === 0) {
          device.relay = createRelay();
        }
        device.relay.merge(server);
      }
      finishDeletions(device.relay);
      copyFromRelay(device.relay, device.store);
      if (isCut()) {
        return reopen(device);
      }
      finishDeletions(device.store);
      if (random(3) === 0 && isCut !== never) {
        person.act(device);
      }
      for (let done = false; !done;) {
        ({ done } = copyPartToRelay(device.store, device.relay, { size: 700 + random(8000) }));
        if (isCut()) {
          if (random(2) !== 0) {
            return reopen(device);
          }
          device.relay = createRelay();
          return undefined;
        }
        finishDeletions(device.relay);
        device.relay.merge(server);
        if (!done && random(4) === 0 && isCut !== never) {
          person.act(device);
        }
      }
      return undefined;
    }
    const never = () => false;
    const pick = () => people[random(3)] ?? people[0];

    for (let round = 0; round < 6; round++) {
      for (let count = 0; count < 15; count++) {
        const who = pick();
        who?.person.act(who.device);
      }
      const who = pick();
      if (who) {
        await syncOnce(who, () => random(5) === 0);
      }
    }
    for (const who of [...people, ...people, ...people]) {
      await syncOnce(who, never);
    }
    const [first, ...others] = people.map(({ device }) => device);
    for (const device of [first, ...others]) {
      if (device && first) {
        expect(brokenIn(device)).toEqual([]);
        expect(orphansIn(device.store)).toEqual([]);
        const before = seenOn(device);
        expect(before).toEqual(seenOn(first));
        await reopen(device);
        expect(seenOn(device)).toEqual(before);
      }
    }
  });
});
