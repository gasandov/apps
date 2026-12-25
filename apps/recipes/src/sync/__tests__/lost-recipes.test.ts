import type { AppStore } from '@/store/create-store';
import { addDish } from '@/store/menus';
import {
  addRecipe,
  deleteRecipe,
  listRecipeIds,
  toggleFavorite,
  updateRecipe,
} from '@/store/recipes';
import { addSampleRecipes } from '@/store/sample-recipes';
import { pastaInput, SAMPLE_IDS } from '@/store/__tests__/helpers';

import { createFakeDevice, createFakeSpace, type FakeDevice, type FakeSpace } from './fake-space';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);
const [SAMPLE] = SAMPLE_IDS;
const PLACEMENT = { day: 0, meal: 'lunch', course: 'Plato fuerte', servings: 2, days: 1 } as const;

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

async function connected(fill?: (store: AppStore) => void): Promise<FakeDevice> {
  const device = createFakeDevice(space, fill);
  devices.push(device);
  device.connect();
  await pass(10_000);
  return device;
}

/** Two devices with the same recipe, both offline. */
async function apart() {
  const one = await connected((store) => addRecipe(store, pastaInput({ title: 'Mole' })));
  const two = await connected();
  const [id = ''] = listRecipeIds(one.store);
  one.disconnect();
  two.disconnect();
  return { one, two, id };
}

async function deleteThenEdit({ one, two, id }: Awaited<ReturnType<typeof apart>>) {
  deleteRecipe(two.store, id);
  await pass(1_000);
  updateRecipe(one.store, id, pastaInput({ title: 'Mole negro' }));
}

it.each([
  ['the device with the edit', ['one', 'two']],
  ['the device with the deletion', ['two', 'one']],
] as const)(
  'names the recipe once, only where it was edited, if %s connects first',
  async (_name, order) => {
    const both = await apart();
    await deleteThenEdit(both);
    for (const name of order) {
      both[name].connect();
      await pass(10_000);
    }
    expect(both.one.lost).toEqual([{ id: both.id, title: 'Mole negro' }]);
    expect(both.two.lost).toEqual([]);
    // Other changes and connections don't say it again.
    addRecipe(both.two.store, pastaInput());
    await pass(10_000);
    both.one.connect();
    await pass(10_000);
    expect(both.one.lost).toHaveLength(1);
  },
);

it('names it too when only the photo is newer, and not for an old photo', async () => {
  const { one, two, id } = await apart();
  one.store.setCell('recipes', id, 'photoUri', 'photo:1');
  const other = addRecipe(one.store, pastaInput({ title: 'Con foto', photoUri: 'photo:2' }));
  for (const device of [one, two]) {
    device.connect();
    await pass(10_000);
    device.disconnect();
  }
  deleteRecipe(two.store, id);
  deleteRecipe(two.store, other);
  await pass(1_000);
  one.store.setCell('recipes', id, 'photoUri', 'photo:3');
  for (const device of [two, one]) {
    device.connect();
    await pass(10_000);
  }
  expect(one.store.getRowIds('recipes')).toEqual([]);
  expect(one.lost).toEqual([{ id, title: 'Mole' }]);
});

it('does not name what was deleted on this device, or by others with nothing newer here', async () => {
  const { one, two, id } = await apart();
  updateRecipe(one.store, id, pastaInput({ title: 'Antes' }));
  one.connect();
  two.connect();
  await pass(10_000);
  deleteRecipe(two.store, id);
  await pass(10_000);
  expect(one.store.hasRow('recipes', id)).toBe(false);
  expect([...one.lost, ...two.lost]).toEqual([]);
});

it('says nothing again if showing it fails', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const both = await apart();
  await deleteThenEdit(both);
  both.one.lost.push = () => {
    throw new Error('Screen');
  };
  both.two.connect();
  both.one.connect();
  await pass(10_000);
  expect(error).toHaveBeenCalledTimes(1);
  expect(both.one.progress.at(-1)).toMatchObject({ isWorking: false, error: undefined });
  error.mockRestore();
});

describe('a sample deleted elsewhere before this device joins', () => {
  const uses: readonly [string, boolean, (store: AppStore) => unknown][] = [
    ['edited', true, (store) => updateRecipe(store, SAMPLE, pastaInput({ title: 'Mi pasta' }))],
    ['a favorite', true, (store) => toggleFavorite(store, SAMPLE)],
    [
      'planned',
      true,
      (store) => addDish(store, { weekStart: '2026-12-21', recipeId: SAMPLE, ...PLACEMENT }),
    ],
    ['never used', false, () => undefined],
  ];

  it.each(uses)('that is %s here: named is %s', async (_name, isNamed, use) => {
    const joining = createFakeDevice(space, addSampleRecipes);
    devices.push(joining);
    const title = () => joining.store.getCell('recipes', SAMPLE, 'title');
    use(joining.store);
    const usedTitle = title();
    await pass(1_000);
    // Later than the use, so no time says that something is lost.
    await connected((store) => {
      addSampleRecipes(store);
      deleteRecipe(store, SAMPLE);
    });
    joining.connect();
    await pass(10_000);
    expect(joining.store.hasRow('recipes', SAMPLE)).toBe(false);
    expect(joining.lost).toEqual(isNamed ? [{ id: SAMPLE, title: usedTitle }] : []);
  });
});
