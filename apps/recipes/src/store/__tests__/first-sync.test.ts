import { createAppStore } from '../create-store';
import { finishFirstDownload } from '../first-sync';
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
import { copyFromRelay, copyToRelay } from '../synced-data';
import { copyPartToRelay } from '../upload-parts';
import { orphansIn, pastaInput, randomFrom, SAMPLE_IDS } from './helpers';
import {
  createRandomPerson,
  deps,
  type Device,
  expectEqualContent,
  finishDeletions,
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

describe('a first download that did not finish', () => {
  it('lets nothing be uploaded, whatever the caller does', async () => {
    const { server } = await spaceWithSamples();
    const fresh = withSamples();
    deleteRecipe(fresh.store, PASTA);
    const before = fresh.store.getMergeableContent();
    fresh.relay = createFirstRelay();
    const { store, relay } = fresh;
    const refused = 'before finishFirstDownload';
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
    const samples = server.getRowIds('recipes').filter((id) => id.startsWith('sample-'));
    await firstSync(server, fresh);
    sync(server, old);
    const after = listRecipeIds(old.store).filter((id) => id.startsWith('sample-'));
    expect(after.sort()).toEqual(samples.sort());
    expect(seenOn(old)).toEqual(seenOn(fresh));
    expect(orphansIn(old.store)).toEqual([]);
    expectEqualContent(old.relay, fresh.relay, server);
  });
});
