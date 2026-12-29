import { type AppStore, createAppStore } from '@/store/create-store';
import { checkDeletions } from '@/store/deletion-rule';
import { exportContent, mergeContent } from '@/store/mergeable-content';
import { photoSent } from '@/store/recipe-photos';
import { addRecipe, deleteRecipe, getRecipe, listRecipeIds, updateRecipe } from '@/store/recipes';
import { addSampleRecipes } from '@/store/sample-recipes';
import { orphansIn, pastaInput, randomFrom, SAMPLE_IDS } from '@/store/__tests__/helpers';

import { MAX_WAIT_MS, QUIET_MS } from '../scheduler';
import { SPACE } from './fake-room';
import {
  createFakeDevice,
  createFakeSpace,
  type FakeDevice,
  type FakeSpace,
  type Step,
} from './fake-space';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const count = (device: FakeDevice, step: Step) =>
  device.steps.filter((other) => other === step).length;
const fillWith = (recipes: number) => (store: AppStore) => {
  for (let index = 0; index < recipes; index++) {
    addRecipe(store, pastaInput({ title: `Receta ${index}` }));
  }
};
const titlesOf = ({ store }: FakeDevice) =>
  listRecipeIds(store)
    .map((id) => store.getCell('recipes', id, 'title'))
    .sort();
const lastOf = <T>(things: readonly T[]) => things[things.length - 1];

let space: FakeSpace;
let devices: FakeDevice[];

beforeEach(() => {
  jest.useFakeTimers({ now: 1_790_000_000_000 });
  space = createFakeSpace();
  devices = [];
});

afterEach(() => {
  devices.forEach((device) => device.disconnect());
  jest.useRealTimers();
});

function newDevice(fill?: (store: AppStore) => void): FakeDevice {
  const device = createFakeDevice(space, fill);
  devices.push(device);
  return device;
}

/** A device that has already synced and has nothing to do. */
async function settledDevice(fill?: (store: AppStore) => void): Promise<FakeDevice> {
  const device = newDevice(fill);
  device.connect();
  await pass(10_000);
  expect(lastOf(device.progress)).toMatchObject({ isWorking: false, error: undefined });
  device.steps.length = 0;
  device.progress.length = 0;
  return device;
}

/** All of them show and hold the same, and the rule has nothing left to do. */
function expectEqual(...all: FakeDevice[]) {
  for (const { store, relay } of all) {
    expect(store.getTables()).toEqual(all[0]?.store.getTables());
    expect(relay.getMergeableContent()).toEqual(space.server.getMergeableContent());
    expect(checkDeletions(store).changes).toEqual({});
    expect(checkDeletions(relay).changes).toEqual({});
    expect(orphansIn(store)).toEqual([]);
  }
}

describe('when an exchange happens', () => {
  it('is about a second after the last change, and only once', async () => {
    const [device, other] = [await settledDevice(), await settledDevice()];
    const id = addRecipe(device.store, pastaInput());
    await pass(QUIET_MS - 100);
    updateRecipe(device.store, id, pastaInput({ title: 'Otra' }));
    await pass(QUIET_MS - 100);
    expect(device.steps).toEqual([]);
    await pass(200);
    expect(count(device, 'save')).toBe(1);
    await pass(QUIET_MS + 500);
    expect(titlesOf(other)).toEqual(['Otra']);
    expectEqual(device, other);

    // What the exchanges themselves write starts no more of them, and no timer is left.
    const steps = [device.steps.length, other.steps.length];
    await pass(DAY);
    expect([device.steps.length, other.steps.length]).toEqual(steps);
    expect(count(device, 'save')).toBe(1);
    expect(count(other, 'save')).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('is not put off forever by someone who keeps typing', async () => {
    const device = await settledDevice(fillWith(1));
    const [id = ''] = listRecipeIds(device.store);
    for (let ms = 0; ms < 4 * MAX_WAIT_MS; ms += 200) {
      device.store.setCell('recipes', id, 'notes', `nota ${ms}`);
      await pass(200);
    }
    expect(count(device, 'save')).toBeGreaterThanOrEqual(3);
    expect(count(device, 'save')).toBeLessThanOrEqual(5);
  });

  it('is not after a transaction that changed nothing', async () => {
    const device = await settledDevice(fillWith(1));
    device.store.transaction(() => undefined);
    device.relay.transaction(() => undefined);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('saying that this device has all that the server has', () => {
  it('is once for each connection, whatever changes later', async () => {
    const [device, other] = [await settledDevice(fillWith(1)), await settledDevice()];
    expect(device.upToDate).toEqual([true]);
    addRecipe(device.store, pastaInput());
    await pass(10_000);
    addRecipe(other.store, pastaInput());
    await pass(10_000);
    expect(device.upToDate).toEqual([true]);
    device.connect();
    await pass(10_000);
    expect(device.upToDate).toEqual([true, true]);
  });

  it('is once what came with the answer is in the saved store', async () => {
    const [device, other] = [await settledDevice(), await settledDevice()];
    device.disconnect();
    addRecipe(other.store, pastaInput({ title: 'Nueva' }));
    await pass(10_000);
    device.connect();
    await pass(10_000);
    expect(titlesOf(device)).toEqual(['Nueva']);
    expect(device.upToDate).toEqual([true, true]);
  });

  it('is after asking the server again, if something had to wait', async () => {
    const ahead = createAppStore(undefined, () => Date.now() + 30 * MINUTE);
    addRecipe(ahead, pastaInput());
    const device = newDevice();
    await mergeContent(device.store, exportContent(ahead).text);
    device.connect();
    await pass(10 * MINUTE);
    expect(device.upToDate).toEqual([]);
    device.steps.length = 0;
    await pass(30 * MINUTE);
    expect(device.upToDate).toEqual([true]);
    expect(count(device, 'loaded')).toBeGreaterThan(0);
  });
});

it('lets a deletion win over an edit made meanwhile, on every device and in the server', async () => {
  const [one, two] = [await settledDevice(fillWith(2)), await settledDevice()];
  const [id = ''] = listRecipeIds(one.store);
  one.store.setCell('recipes', id, 'photoUri', 'photo:1');
  deleteRecipe(two.store, id);
  await pass(10);
  updateRecipe(one.store, id, pastaInput({ title: 'Editada', photoUri: 'photo:1' }));
  await pass(20_000);
  expect(one.store.hasRow('recipes', id)).toBe(false);
  expect(space.server.hasRow('recipes', id)).toBe(false);
  expectEqual(one, two);
});

it('leaves one photo for a recipe when two devices picked one each', async () => {
  const one = await settledDevice(fillWith(1));
  const two = await settledDevice();
  const [recipeId = ''] = one.store.getRowIds('recipes');
  for (const [index, { store }] of [one, two].entries()) {
    store.setCell('recipes', recipeId, 'photoUri', 'photo:x'); // Without one, it was taken away.
    photoSent(store, { photoId: `photo ${index}`, recipeId, pickedAt: index }, SPACE, Date.now());
  }
  await pass(MINUTE);
  expectEqual(one, two);
  const { 'photo 0': older, 'photo 1': newer } = one.store.getTable('recipePhotos');
  expect([typeof older?.replacedAt, newer?.replacedAt]).toEqual(['number', null]);
});

it('corrects the date of a photo that was picked with a clock ahead', async () => {
  const one = await settledDevice(fillWith(1));
  const [recipeId = ''] = one.store.getRowIds('recipes');
  one.store.setCell('recipes', recipeId, 'photoPickedAt', Date.now() + 1e10);
  await pass(MINUTE);
  expect(one.store.getCell('recipes', recipeId, 'photoPickedAt')).toBeLessThanOrEqual(Date.now());
});

it('sends which photo was replaced also if the other one comes at the very end', async () => {
  const one = await settledDevice(fillWith(1));
  const [recipeId = ''] = one.store.getRowIds('recipes');
  one.store.setCell('recipes', recipeId, 'photoUri', 'photo:x');
  photoSent(one.store, { photoId: 'mine', recipeId, pickedAt: 1 }, SPACE, Date.now());
  one.onStep = (step) => {
    // Only the last `receive` comes after this.
    if (step === 'send' && !space.server.hasRow('recipePhotos', 'theirs')) {
      const row = { recipeId, pickedAt: 2, replacedAt: null };
      space.server.setRow('recipePhotos', 'theirs', row);
      one.relay.merge(space.server);
    }
  };
  await pass(MINUTE);
  expect(typeof space.server.getCell('recipePhotos', 'mine', 'replacedAt')).toBe('number');
  expect(space.server.getCell('recipePhotos', 'theirs', 'replacedAt')).toBeNull();
});

it('also deletes from the server what only a newer version of the app knows', async () => {
  const [one, two] = [await settledDevice(fillWith(2)), await settledDevice()];
  const [id = ''] = listRecipeIds(one.store);
  deleteRecipe(one.store, id);
  await pass(10_000);
  // The saved store ignores this cell, so only the relay can delete it.
  space.server.setCell('recipes', id, 'fromTheFuture', 'x');
  one.relay.applyMergeableChanges(space.server.getMergeableContent());
  await pass(10_000);
  expect(space.server.hasRow('recipes', id)).toBe(false);
  expectEqual(one, two);
});

describe('a large upload', () => {
  it('goes in parts, each one once the server has the last, and says what is left', async () => {
    const device = newDevice(fillWith(30));
    const seen: number[] = [];
    device.onStep = (step) => {
      if (step === 'send') {
        // Before each part: the server has all that the relay has.
        expect(device.relay.getMergeableContentHashes()).toEqual(
          space.server.getMergeableContentHashes(),
        );
        seen.push(space.server.getRowIds('recipes').length);
      }
    };
    device.connect(12_000);
    await pass(5 * MINUTE);
    expect(seen.length).toBeGreaterThan(3);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(space.server.getRowIds('recipes')).toHaveLength(30);
    const left = device.progress.map(({ recipesLeft }) => recipesLeft);
    const largest = Math.max(...left);
    expect(largest).toBeGreaterThan(20);
    const falling = left.slice(left.indexOf(largest));
    expect(falling).toEqual([...falling].sort((a, b) => b - a));
    expect(lastOf(device.progress)).toMatchObject({ isWorking: false, recipesLeft: 0 });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('sends a photo once the server has its recipe, however small both are', async () => {
    const device = await settledDevice(fillWith(1));
    const seen: number[][] = [];
    device.onStep = (step) => {
      if (step === 'send') {
        seen.push(['recipes', 'recipePhotos'].map((id) => space.server.getRowIds(id).length));
      }
    };
    const recipeId = addRecipe(device.store, pastaInput());
    photoSent(device.store, { photoId: 'one', recipeId, pickedAt: 1 }, SPACE, Date.now());
    await pass(MINUTE);
    expect(seen.slice(0, 2)).toEqual([
      [1, 0],
      [2, 0],
    ]);
    expect(space.server.getRowIds('recipePhotos')).toEqual(['one']);
  });

  it('takes a smaller size for the next parts', async () => {
    const device = newDevice(fillWith(30));
    let parts = 0;
    device.onStep = (step) => {
      if (step === 'send' && ++parts === 2) {
        device.scheduler?.setPartSize(5_000);
      }
    };
    device.connect(20_000);
    await pass(5 * MINUTE);
    expect(parts).toBeGreaterThanOrEqual(5);
    expect(space.server.getRowIds('recipes')).toHaveLength(30);
  });

  it('waits until the synchronizer is idle, as TinyBase leaves out what changes while it loads', async () => {
    const device = await settledDevice();
    const wasIdle: unknown[] = [];
    device.onStep = (step) => {
      if (step === 'merge') {
        void device.channel?.load(); // The server sends something just now.
      } else if (step === 'send' || step === 'save') {
        wasIdle.push(device.channel?.isIdle());
      }
    };
    space.server.setCell('recipes', 'x', 'title', 'De otro');
    addRecipe(device.store, pastaInput());
    await pass(MINUTE);
    expect(wasIdle.length).toBeGreaterThan(1);
    expect(new Set(wasIdle)).toEqual(new Set([true]));
    expect(space.server.getRowIds('recipes')).toHaveLength(2);
  });
});

describe('changes from too far ahead', () => {
  function addAhead(ms: number) {
    const ahead = createAppStore(undefined, () => Date.now() + ms);
    addRecipe(ahead, pastaInput({ title: 'Del futuro' }));
    return exportContent(ahead).text;
  }

  it('wait without exchanging anything, and go when their time comes', async () => {
    const [device, other] = [await settledDevice(), await settledDevice()];
    await mergeContent(device.store, addAhead(20 * MINUTE));
    const start = Date.now();
    await pass(QUIET_MS + 1_000);
    const { heldUntil = 0, error } = lastOf(device.progress) ?? {};
    expect(error).toBeUndefined();
    expect(Math.abs(heldUntil - (start + 15 * MINUTE))).toBeLessThan(1_000);
    expect(count(device, 'save')).toBe(0);
    await pass(14 * MINUTE);
    expect(other.store.getRowIds('recipes')).toEqual([]);
    await pass(2 * MINUTE);
    expect(titlesOf(other)).toEqual(['Del futuro']);
    expect(lastOf(device.progress)?.heldUntil).toBeUndefined();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('may be years ahead, which is longer than a timer can wait', async () => {
    const device = await settledDevice();
    await mergeContent(device.store, addAhead(365 * DAY));
    await pass(DAY);
    // Once an hour, not again and again: `setTimeout` runs at once if asked for too long.
    expect(count(device, 'send')).toBeLessThan(80);
    expect(count(device, 'save') + count(device, 'load')).toBe(0);
    await pass(DAY);
    expect(space.server.getRowIds('recipes')).toEqual([]);
  });

  it('go soon after the person corrects a clock that was behind', async () => {
    const [device, other] = [await settledDevice(), await settledDevice()];
    jest.setSystemTime(Date.now() - DAY);
    space.server.setCell('recipes', 'x', 'title', 'De ahora');
    await mergeContent(device.store, addAhead(DAY));
    await pass(MINUTE);
    expect(lastOf(device.progress)?.heldUntil).toBeGreaterThan(Date.now() + DAY / 2);
    jest.setSystemTime(Date.now() + DAY);
    await pass(61 * MINUTE);
    expect(titlesOf(other)).toContain('Del futuro');
  });
});

describe('an error', () => {
  const failing: Step[] = ['merge', 'load', 'save', 'send', 'saveToDisk', 'firstSyncDone'];

  it.each(failing)(
    'in "%s" is shown, breaks nothing, and is over with the next try',
    async (bad) => {
      const other = await settledDevice(fillWith(3));
      const device = newDevice(fillWith(20));
      const before = getRecipe(device.store, listRecipeIds(device.store)[0] ?? '');
      let failures = 0;
      device.onStep = (step) => {
        if (step === bad && failures < 3) {
          failures++;
          throw new Error(`No ${bad}`);
        }
      };
      device.connect(20_000);
      await pass(5_000);
      expect(device.progress).toContainEqual(
        expect.objectContaining({ isWorking: false, error: new Error(`No ${bad}`) }),
      );
      expect(getRecipe(device.store, before?.id ?? '')).toEqual(before);
      expect(checkDeletions(device.store).changes).toEqual({});
      await pass(10 * MINUTE);
      expect(failures).toBe(3);
      expect(lastOf(device.progress)).toMatchObject({ isWorking: false, error: undefined });
      expect(titlesOf(other)).toHaveLength(23);
      expectEqual(device, other);
    },
  );

  it('that goes on is tried again more and more slowly, and a change tries at once', async () => {
    const device = await settledDevice();
    device.onStep = (step) => {
      if (step === 'merge' || step === 'send') {
        throw new Error('Always');
      }
    };
    addRecipe(device.store, pastaInput());
    await pass(DAY);
    expect(device.steps.length).toBeGreaterThan(100);
    expect(device.steps.length).toBeLessThan(200);
    device.onStep = () => undefined;
    addRecipe(device.store, pastaInput());
    await pass(5_000);
    expect(space.server.getRowIds('recipes')).toHaveLength(2);
  });

  it('is not tried again sooner because of held changes whose time has passed', async () => {
    const device = await settledDevice();
    const ahead = createAppStore(undefined, () => Date.now() + 30 * MINUTE);
    addRecipe(ahead, pastaInput());
    await mergeContent(device.store, exportContent(ahead).text);
    await pass(5_000);
    expect(lastOf(device.progress)?.heldUntil).toBeDefined();
    device.onStep = (step) => {
      if (step === 'merge') {
        throw new Error('Always');
      }
    };
    addRecipe(device.store, pastaInput());
    space.server.setCell('recipes', 'x', 'title', 'De otro');
    device.relay.applyMergeableChanges(space.server.getMergeableContent());
    await pass(120 * MINUTE);
    device.steps.length = 0;
    await pass(60 * MINUTE);
    expect(count(device, 'merge')).toBeLessThanOrEqual(7);
    device.onStep = () => undefined;
    addRecipe(device.store, pastaInput());
    await pass(5_000);
    expect(space.server.getRowIds('recipes')).toHaveLength(4);
  });

  it('is not in showing the progress', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const device = newDevice(fillWith(2));
    device.progress.push = () => {
      throw new Error('Screen');
    };
    device.connect();
    await pass(5_000);
    expect(space.server.getRowIds('recipes')).toHaveLength(2);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('is a server that does not get the changes, and no other part follows', async () => {
    const device = await settledDevice();
    device.loseMessages();
    device.scheduler?.setPartSize(20_000);
    fillWith(30)(device.store);
    await pass(3 * MINUTE);
    expect(device.relay.getRowIds('recipes').length).toBeGreaterThan(0);
    expect(device.relay.getRowIds('recipes').length).toBeLessThan(15);
    expect(device.progress.some(({ error }) => String(error).includes('did not get'))).toBe(true);
  });
});

/** A device joining with samples, two parts of its own, and something to download. */
async function joining() {
  const old = await settledDevice((store) => {
    addSampleRecipes(store);
    fillWith(3)(store);
  });
  const device = newDevice((store) => {
    addSampleRecipes(store);
    fillWith(8)(store);
    deleteRecipe(store, SAMPLE_IDS[0]);
  });
  return { old, device };
}

const FIRST_STEPS = 22;
const stepNumbers = Array.from({ length: FIRST_STEPS }, (_step, index) => index + 1);

describe('at each step of a first sync with several parts', () => {
  it('there are more steps than those tried here', async () => {
    const { device } = await joining();
    device.connect(12_000);
    await pass(MINUTE);
    expect(device.steps.length).toBeGreaterThan(12);
    expect(device.steps.length).toBeLessThanOrEqual(FIRST_STEPS);
  });

  it.each(stepNumbers)('it can stop, and nothing goes on (step %i)', async (last) => {
    const { old, device } = await joining();
    let done = 0;
    let atStop: unknown;
    const now = () => [device.store, device.relay].map((held) => held.getMergeableContentHashes());
    device.onStep = () => {
      if (++done === last) {
        device.disconnect();
        atStop = now();
      }
    };
    device.connect(12_000);
    await pass(MINUTE);
    if (atStop !== undefined) {
      // Only what had already started may end: one answer, or one save.
      expect(done - last).toBeLessThanOrEqual(1);
      expect(now()).toEqual(atStop);
    }
    expect(jest.getTimerCount()).toBe(0);

    // The app closes and opens, and goes on.
    device.onStep = () => undefined;
    await device.reopen();
    device.connect(12_000);
    await pass(2 * MINUTE);
    expect(device.store.getRowIds('recipes')).toHaveLength(14);
    expectEqual(old, device);
  });

  it.each(stepNumbers)('someone can edit on either side (step %i)', async (chosen) => {
    const { old, device } = await joining();
    const [, sample] = SAMPLE_IDS;
    let done = 0;
    device.onStep = () => {
      if (++done === chosen) {
        updateRecipe(device.store, sample, pastaInput({ title: 'Editada aquí' }));
        addRecipe(device.store, pastaInput({ title: 'Nueva aquí' }));
        addRecipe(old.store, pastaInput({ title: 'Nueva allí' }));
      }
    };
    device.connect(12_000);
    await pass(2 * MINUTE);
    if (done >= chosen) {
      expect(titlesOf(old)).toEqual(
        expect.arrayContaining(['Editada aquí', 'Nueva aquí', 'Nueva allí']),
      );
      expect(old.store.getRowIds('recipes')).toHaveLength(16);
    }
    expectEqual(old, device);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('the first sync', () => {
  it('is done only once the samples are back and saved, and before anything is sent', async () => {
    const { old, device } = await joining();
    device.connect();
    await pass(MINUTE);
    const [saved, done, sent] = (['savedToDisk', 'firstSyncDone', 'send'] as const).map((step) =>
      device.steps.indexOf(step),
    );
    expect(saved).toBeGreaterThan(0);
    expect(done).toBeGreaterThan(saved ?? 0);
    expect(sent).toBeGreaterThan(done ?? 0);
    expect(count(device, 'firstSyncDone')).toBe(1);
    await device.reopen();
    expect(device.store.hasRow('recipes', SAMPLE_IDS[0])).toBe(true);
    expect(old.store.hasRow('recipes', SAMPLE_IDS[0])).toBe(true);
  });

  /** A device that deleted a sample, in a space without samples. */
  async function withoutSample() {
    const old = await settledDevice(fillWith(1));
    const device = newDevice((store) => {
      addSampleRecipes(store);
      deleteRecipe(store, SAMPLE_IDS[0]);
    });
    return { old, device };
  }

  /** A third device joins right now with all samples, and the server has them at once. */
  function addSamplesToSpace() {
    const third = createAppStore();
    addSampleRecipes(third);
    updateRecipe(third, SAMPLE_IDS[0], pastaInput({ title: 'En uso' }));
    space.server.applyMergeableChanges(third.getMergeableContent());
  }

  function expectSampleOn(...all: FakeDevice[]) {
    for (const { store } of all) {
      expect(getRecipe(store, SAMPLE_IDS[0])?.title).toBe('En uso');
    }
    expect(space.server.hasRow('recipes', SAMPLE_IDS[0])).toBe(true);
    expectEqual(...all);
  }

  it('brings back a sample that arrives at any step before it is done', async () => {
    const steps = await (async () => {
      const { device } = await withoutSample();
      device.connect();
      await pass(MINUTE);
      return device.steps.indexOf('firstSyncDone');
    })();
    expect(steps).toBeGreaterThan(4);
    for (let chosen = 1; chosen <= steps; chosen++) {
      space = createFakeSpace();
      const { old, device } = await withoutSample();
      device.onStep = () => {
        if (device.steps.length === chosen) {
          addSamplesToSpace();
          device.relay.applyMergeableChanges(space.server.getMergeableContent());
        }
      };
      device.connect();
      await pass(MINUTE);
      expect(count(device, 'firstSyncDone')).toBe(1);
      expectSampleOn(old, device);
    }
  });

  it('brings back a sample that arrives while it waits for the synchronizer', async () => {
    const { old, device } = await withoutSample();
    device.onStep = (step) => {
      if (step === 'merge' && count(device, 'merge') === 1) {
        addSamplesToSpace();
        void device.channel?.load();
      }
    };
    device.connect();
    await pass(MINUTE);
    expect(count(device, 'saveToDisk')).toBe(2);
    expectSampleOn(old, device);
  });

  it('sends in the same instant that it is done', async () => {
    const { device } = await withoutSample();
    device.onStep = (step) => {
      if (step === 'firstSyncDone') {
        void Promise.resolve().then(() => device.steps.push('loaded'));
      }
    };
    device.connect();
    await pass(MINUTE);
    const done = device.steps.indexOf('firstSyncDone');
    expect(device.steps.slice(done, done + 3)).toEqual(['firstSyncDone', 'send', 'loaded']);
  });

  it('starts again with the same relay if it was stopped while it saved', async () => {
    const { old, device } = await withoutSample();
    device.onStep = (step) => {
      if (step === 'saveToDisk' && count(device, 'saveToDisk') === 1) {
        device.scheduler?.stop();
      }
    };
    device.connect();
    await pass(MINUTE);
    addSamplesToSpace();
    device.restart();
    await pass(MINUTE);
    expect(count(device, 'firstSyncDone')).toBe(1);
    expectSampleOn(old, device);
  });

  it.each([false, true])('uploads nothing until it is saved (restarted: %s)', async (restarts) => {
    const { old, device } = await withoutSample();
    device.canSave = false;
    device.connect();
    await pass(MINUTE);
    expect(device.steps).not.toContain('firstSyncDone');
    expect(device.steps).not.toContain('send');
    expect(String(lastOf(device.progress)?.error)).toContain('could not be saved');
    addSamplesToSpace();
    device.canSave = true;
    if (restarts) {
      device.restart();
    }
    await pass(10 * MINUTE);
    expect(count(device, 'firstSyncDone')).toBe(1);
    expectSampleOn(old, device);
  });
});

it('works with two tabs that both connect, or that close at any moment', async () => {
  const other = await settledDevice(fillWith(2));
  const [one, two] = [newDevice(), newDevice()];
  one.connect();
  two.connect();
  await pass(10_000);
  /** What the tabs do through the saved data: each merges in what the other has. */
  async function shareTabs() {
    await mergeContent(one.store, exportContent(two.store).text);
    await mergeContent(two.store, exportContent(one.store).text);
  }
  addRecipe(one.store, pastaInput({ title: 'De una' }));
  await shareTabs();
  await pass(10_000);
  expect(titlesOf(other)).toContain('De una');
  expectEqual(one, two, other);

  addRecipe(one.store, pastaInput({ title: 'Antes de cerrar' }));
  await shareTabs();
  one.disconnect();
  await pass(10_000);
  expect(titlesOf(other)).toContain('Antes de cerrar');
  expectEqual(two, other);
  expect(jest.getTimerCount()).toBe(0);
});

describe('random runs of two devices, with parts, errors, stops and reopenings', () => {
  const seeds = Array.from({ length: 25 }, (_seed, index) => index + 1);

  it.each(seeds)('end equal, with nothing lost (seed %i)', async (seed) => {
    const random = randomFrom(seed);
    const both = [newDevice(addSampleRecipes), newDevice(addSampleRecipes)];
    const deleted = new Set<string>();
    const added = new Set<string>();
    both.forEach((device) => {
      device.onStep = () => {
        if (random(25) === 0) {
          throw new Error('Random');
        }
      };
    });
    const save = (device: FakeDevice) => (device.disk = exportContent(device.store).text);
    for (let turn = 0; turn < 40; turn++) {
      const device = both[random(2)];
      if (device === undefined) {
        continue;
      }
      const { store } = device;
      const ids = store.getRowIds('recipes');
      const id = ids[random(ids.length)] ?? '';
      const actions = [
        () => added.add(addRecipe(store, pastaInput({ title: `Nueva ${turn}` }))),
        () => updateRecipe(store, id, pastaInput({ title: `Editada ${turn}` })),
        // Samples deleted before the first sync come back, so they aren't counted.
        () => !id.startsWith('sample-') && deleteRecipe(store, id) && deleted.add(id),
        () => fillWith(8)(store),
        () => device.connect(8_000 + random(20_000)),
        () => device.disconnect(),
        () => device.reopen(),
      ];
      await actions[random(actions.length)]?.();
      save(device);
      await pass(random(3_000));
      save(device);
    }
    both.forEach((device) => {
      device.onStep = () => undefined;
      device.connect(15_000);
    });
    await pass(20 * MINUTE);
    const [one, two] = both;
    if (one === undefined || two === undefined) {
      throw new Error('Two devices are needed');
    }
    expectEqual(one, two);
    for (const id of added) {
      expect([id, one.store.hasRow('recipes', id)]).toEqual([id, !deleted.has(id)]);
    }
    SAMPLE_IDS.forEach((id) => expect(one.store.hasRow('recipes', id)).toBe(true));
    expect(jest.getTimerCount()).toBe(0);
  });
});
