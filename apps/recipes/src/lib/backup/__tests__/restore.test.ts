import { addExtraItem } from '@/store/grocery';
import { addDish, removeDish } from '@/store/menus';
import {
  addRecipe,
  deleteRecipe,
  getRecipe,
  isFavorite,
  toggleFavorite,
  updateRecipe,
} from '@/store/recipes';
import { addSampleRecipes } from '@/store/sample-recipes';
import { MOCK_ID_PREFIX } from '@/store/synced-data';
import { orphansIn, pastaInput, randomFrom, SAMPLE_IDS } from '@/store/__tests__/helpers';
import {
  createRandomPerson,
  deps,
  type Device,
  expectEqualContent,
  newDevice,
  newServer,
  now,
  reopen,
  resetClock,
  setTime,
  SPACE,
  sync,
  syncAll,
  WEEK,
} from '@/store/__tests__/sync-helpers';
import type { AppStore } from '@/store/create-store';
import {
  deletedRecipesFromTable,
  hasRecipe,
  isRecentlyDeleted,
  moveToRecentlyDeleted,
  recoverRecipe,
} from '@/store/recently-deleted';
import { photoSent, photoToShow } from '@/store/recipe-photos';
import { createDeletionKeeper } from '@/store/keep-deletions';

import { applyRestore } from '../apply-restore';
import type { BackupRecipe } from '../backup-json';
import type { OpenBackup } from '../read-backup';
import { idInRecipe, planRestore } from '../restore-plan';
import { summarizeRestore } from '../restore-summary';
import { writeBackup } from '../write-backup';
import { backupOf, fakePhoto, openBackup, openDevice } from './backup-helpers';

jest.mock('@/lib/uuid', () => ({}));

beforeEach(resetClock);

type Opened = Awaited<ReturnType<typeof openDevice>>;

const PLACEMENT = { day: 1, meal: 'lunch', course: 'main', servings: 2, days: 1 } as const;

const takeBackup = async ({ store, readPhoto }: Pick<Opened, 'store' | 'readPhoto'>) =>
  openBackup(await backupOf(store, readPhoto));
const restore = (device: Opened, backup: OpenBackup) => applyRestore({ ...device, backup, now });
const titles = (store: AppStore) =>
  store.getRowIds('recipes').map((id) => store.getCell('recipes', id, 'title'));
const actionsOf = (store: AppStore, { data }: OpenBackup) =>
  planRestore(store, data).recipes.map(({ action }) => action);

/** Restores on a device of the sync tests, which has no disk. */
async function restoreOn({ store }: Device, backup: OpenBackup) {
  const { restorePhoto, removePhoto } = await openDevice();
  const storage = {
    merge: createDeletionKeeper(store).merge,
    save: async () => true,
    whenSaved: (action: () => void) => action(),
  };
  const result = await applyRestore({ store, storage, backup, restorePhoto, removePhoto, now });
  expect(result.status).toBe('done');
}

/** A phone with a recipe that has everything. */
async function fullDevice() {
  const device = await openDevice();
  const { store, photos } = device;
  photos.set('photo:a', fakePhoto(1));
  const id = addRecipe(store, pastaInput({ photoUri: 'photo:a' }), deps);
  toggleFavorite(store, id, deps);
  addDish(store, { weekStart: WEEK, recipeId: id, ...PLACEMENT }, deps);
  addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
  return { ...device, id };
}

const contentOf = (store: AppStore) => {
  const { recipes, ...tables } = store.getTables();
  const withoutPhotos = Object.entries(recipes ?? {}).map(([id, recipe]) => [
    id,
    { ...recipe, photoUri: recipe.photoUri !== '' },
  ]);
  return { ...tables, recipes: Object.fromEntries(withoutPhotos) };
};

describe('restoring on an empty device', () => {
  it('brings everything back, photos included, and saves it', async () => {
    const old = await fullDevice();
    const device = await openDevice();
    const result = await restore(device, await takeBackup(old));
    expect(result).toMatchObject({ status: 'done', problems: [] });
    expect(contentOf(device.store)).toEqual(contentOf(old.store));
    expect([...device.photos.values()]).toEqual([fakePhoto(1)]);

    const reopened = await openDevice(device.disk);
    expect(reopened.store.getTables()).toEqual(device.store.getTables());
  });

  it('changes nothing the second time', async () => {
    const backup = await takeBackup(await fullDevice());
    const device = await openDevice();
    await restore(device, backup);
    const { photos, store } = device;
    const [content, uris] = [store.getMergeableContent(), [...photos.keys()]];
    await restore(device, backup);
    expect(store.getMergeableContent()).toEqual(content);
    expect([...photos.keys()]).toEqual(uris);
  });

  it('does not add the samples again, nor those deleted here', async () => {
    const old = await openDevice();
    addSampleRecipes(old.store);
    const backup = await takeBackup(old);
    const device = await openDevice();
    addSampleRecipes(device.store);
    deleteRecipe(device.store, SAMPLE_IDS[0]);
    await restore(device, backup);
    expect(device.store.getRowIds('recipes').sort()).toEqual([...SAMPLE_IDS.slice(1)].sort());
  });

  it('brings back a deleted sample that the person had edited', async () => {
    const device = await openDevice();
    addSampleRecipes(device.store);
    updateRecipe(device.store, SAMPLE_IDS[0], pastaInput({ title: 'Mi pasta' }), deps);
    const backup = await takeBackup(device);
    deleteRecipe(device.store, SAMPLE_IDS[0]);
    await restore(device, backup);
    expect(titles(device.store)).toContain('Mi pasta');
  });
});

describe('a recipe that is in both places', () => {
  it('stays as it is if it was edited here later', async () => {
    const device = await fullDevice();
    const backup = await takeBackup(device);
    updateRecipe(device.store, device.id, pastaInput({ title: 'N', photoUri: 'photo:a' }), deps);
    const content = device.store.getMergeableContent();
    expect(actionsOf(device.store, backup)).toEqual(['newerHere']);
    await restore(device, backup);
    expect(device.store.getMergeableContent()).toEqual(content);
  });

  it('takes the later edit of the file, with its lines and steps', async () => {
    const device = await fullDevice();
    const { id } = device;
    await device.storage.save();
    const old = await openDevice(device.disk);
    old.photos.set('photo:a', fakePhoto(5));
    const edited = pastaInput({ title: 'Nueva', steps: ['Uno.'], ingredients: [] });
    updateRecipe(device.store, id, { ...edited, photoUri: 'photo:a' }, deps);
    const backup = await takeBackup(device);

    expect(actionsOf(old.store, backup)).toEqual(['update']);
    await restore(old, backup);
    expect(getRecipe(old.store, id)).toMatchObject({
      ...edited,
      updatedAt: device.store.getCell('recipes', id, 'updatedAt'),
    });
    // Nothing says which photo is newer, and this may be its only copy.
    expect([...old.photos.values()]).toEqual([fakePhoto(5)]);
    expect(actionsOf(old.store, backup)).toEqual(['same']);
  });

  it('never loses an edit made after the clock was corrected', async () => {
    const device = await openDevice();
    const id = addRecipe(device.store, pastaInput(), {
      newId: deps.newId,
      now: () => Date.UTC(2090, 0),
    });
    const backup = await takeBackup(device);
    updateRecipe(device.store, id, pastaInput({ title: 'Con la hora bien' }), deps);
    await restore(device, backup);
    expect(titles(device.store)).toEqual(['Con la hora bien']);
  });

  it('gets its photo if it has none here, whoever edited it last', async () => {
    const old = await fullDevice();
    const backup = await takeBackup(old);
    const [a, b, server] = [{ ...newDevice(), store: old.store }, newDevice(), newServer()];
    syncAll(server, a, b);
    updateRecipe(b.store, old.id, pastaInput({ title: 'Otra' }), deps);
    await restoreOn(b, backup);
    expect(getRecipe(b.store, old.id)).toMatchObject({
      title: 'Otra',
      photoUri: expect.stringContaining('restored'),
    });
  });

  it('gets it with the date when it was picked, and not as the last one', async () => {
    const { store, readPhoto, id } = await fullDevice();
    const pickedAt = store.getCell('recipes', id, 'photoPickedAt') ?? 0;
    expect(pickedAt).toBeGreaterThan(0);
    updateRecipe(store, id, pastaInput({ title: 'Después', photoUri: 'photo:a' }), deps);
    const backup = await takeBackup({ store, readPhoto });
    const phone = await openDevice();
    await restore(phone, backup);
    expect(phone.store.getCell('recipes', id, 'photoPickedAt')).toBe(pickedAt);

    // A photo that was picked since then, and is already in the cloud, is still the one shown.
    const later = { photoId: 'later', recipeId: id, pickedAt: pickedAt + 1 };
    photoSent(phone.store, later, SPACE, now());
    expect(photoToShow(phone.store, id, SPACE, now())).toMatchObject({ photoId: 'later' });
  });

  it('gets it as picked now at most, from a device whose clock was ahead', async () => {
    const { store, readPhoto, id } = await fullDevice();
    const { data, ...backup } = await takeBackup({ store, readPhoto });
    const ahead = now() + 365 * 24 * 60 * 60_000;
    const phone = await openDevice();
    const recipes = data.recipes.map((recipe) => ({ ...recipe, photoPickedAt: ahead }));
    await restore(phone, { ...backup, data: { ...data, recipes } });
    expect(phone.store.getCell('recipes', id, 'photoPickedAt')).toBeLessThanOrEqual(now());

    // Or it would win for a year over any photo that someone picks.
    const later = { photoId: 'later', recipeId: id, pickedAt: now() };
    photoSent(phone.store, later, SPACE, now());
    expect(photoToShow(phone.store, id, SPACE, now())).toMatchObject({ photoId: 'later' });
  });

  it('gets it with the date of the recipe from a file of before, that does not say it', async () => {
    const { store, readPhoto, id } = await fullDevice();
    const { data, ...backup } = await takeBackup({ store, readPhoto });
    const recipes = data.recipes.map(({ photoPickedAt: _pickedAt, ...recipe }) => recipe);
    const phone = await openDevice();
    await restore(phone, { ...backup, data: { ...data, recipes } });
    expect(phone.store.getCell('recipes', id, 'photoPickedAt')).toBe(
      phone.store.getCell('recipes', id, 'updatedAt'),
    );
  });

  it('keeps its photo if the file does not have it', async () => {
    const { store, photos, ...device } = await fullDevice();
    const other = await openDevice({ text: device.disk.text });
    updateRecipe(other.store, device.id, pastaInput({ title: 'Nueva' }), deps);
    await restore({ store, photos, ...device }, await takeBackup(other));
    expect(getRecipe(store, device.id)).toMatchObject({ title: 'Nueva', photoUri: 'photo:a' });
    expect(photos.has('photo:a')).toBe(true);
  });

  it('is still a favorite or not as it was last marked', async () => {
    const device = await fullDevice();
    const backup = await takeBackup(device);
    toggleFavorite(device.store, device.id, deps);
    await restore(device, backup);
    expect(isFavorite(device.store, device.id)).toBe(false);
  });
});

describe('the menu', () => {
  it('leaves a week alone if it has anything here', async () => {
    const device = await fullDevice();
    const backup = await takeBackup(device);
    const other = await openDevice();
    addExtraItem(other.store, WEEK, { name: 'pan' }, deps);
    await restore(other, backup);
    expect(other.store.getRowIds('menuItems')).toEqual([]);
    expect(other.store.getRowIds('groceryItems')).toHaveLength(1);
  });

  it('does not plan again a dish that was taken off', async () => {
    const device = await fullDevice();
    const backup = await takeBackup(device);
    device.store.getRowIds('menuItems').forEach((id) => removeDish(device.store, id));
    device.store.getRowIds('groceryItems').forEach((id) => device.store.delRow('groceryItems', id));
    await restore(device, backup);
    expect(device.store.getRowIds('menuItems')).toEqual([]);
  });
});

describe('a deleted recipe', () => {
  it('comes back once, with all it had, however many times it is restored', async () => {
    const device = await fullDevice();
    const { store, id } = device;
    const before = getRecipe(store, id);
    const backup = await takeBackup(device);
    deleteRecipe(store, id);
    expect(actionsOf(store, backup)).toEqual(['comesBack']);
    await restore(device, backup);
    await restore(device, backup);
    const [newId = ''] = store.getRowIds('recipes');
    expect(store.getRowIds('recipes')).toHaveLength(1);
    expect(getRecipe(store, newId)).toEqual({
      ...before,
      id: newId,
      photoUri: expect.stringContaining('restored'),
    });
    expect(isFavorite(store, newId)).toBe(true);

    // Deleted once more, it comes back once more, from the old file and from a new one.
    const newBackup = await takeBackup(device);
    deleteRecipe(store, newId);
    await restore(device, backup);
    await restore(device, newBackup);
    expect(store.getRowIds('recipes')).toHaveLength(1);
    expect(orphansIn(store)).toEqual([]);
  });

  it('stays back on both devices after they sync, open again and sync once more', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    syncAll(server, a, b);
    const backup = await openBackup(await backupOf(a.store));
    deleteRecipe(b.store, id);
    syncAll(server, a, b);
    expect(titles(a.store)).toEqual([]);

    await restoreOn(a, backup);
    syncAll(server, a, b);
    await reopen(a);
    await reopen(b);
    syncAll(server, a, b);
    for (const { store } of [a, b]) {
      expect(titles(store)).toEqual(['Pasta con jitomate']);
      const [newId = ''] = store.getRowIds('recipes');
      expect(getRecipe(store, newId)).toMatchObject(pastaInput());
      expect(orphansIn(store)).toEqual([]);
    }
    expectEqualContent(a.relay, b.relay);
  });

  it('is whole although another device had edited the old one without connection', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    syncAll(server, a, b);
    const backup = await openBackup(await backupOf(a.store));
    deleteRecipe(a.store, id);
    sync(server, a);
    await restoreOn(a, backup); // Not sent yet.
    updateRecipe(b.store, id, pastaInput({ title: 'Editada sin conexión' }), deps);
    syncAll(server, b);
    syncAll(server, a, b);
    for (const { store } of [a, b]) {
      expect(titles(store)).toEqual(['Pasta con jitomate']);
    }
  });

  it('is the same recipe if both devices restore it', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    syncAll(server, a, b);
    const backup = await openBackup(await backupOf(a.store));
    deleteRecipe(a.store, id);
    syncAll(server, a, b);
    await restoreOn(a, backup);
    await restoreOn(b, backup);
    syncAll(server, a, b);
    const [newId = '', ...others] = b.store.getRowIds('recipes');
    expect(others).toEqual([]);
    expect(getRecipe(b.store, newId)).toMatchObject(pastaInput());
  });
});

describe('a new device that restores first and syncs later', () => {
  async function oldSpace() {
    const [a, server] = [newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    syncAll(server, a);
    return { a, server, id, backup: await openBackup(await backupOf(a.store)) };
  }

  it('has each recipe once, with each line once', async () => {
    const { a, server, id, backup } = await oldSpace();
    const phone = newDevice();
    await restoreOn(phone, backup);
    syncAll(server, phone, a);
    expect(phone.store.getRowIds('recipes')).toEqual([id]);
    expect(getRecipe(phone.store, id)).toMatchObject(pastaInput());
    expect(phone.store.getTables()).toEqual(a.store.getTables());
  });

  it('does not undo what was edited in the space after the backup', async () => {
    const { a, server, id, backup } = await oldSpace();
    const edited = pastaInput({ title: 'Mejorada', steps: ['Solo uno.'] });
    updateRecipe(a.store, id, edited, deps);
    syncAll(server, a);
    const phone = newDevice();
    await restoreOn(phone, backup);
    syncAll(server, phone, a);
    for (const { store } of [phone, a]) {
      expect(getRecipe(store, id)).toMatchObject(edited);
    }
  });

  it('gets a recipe deleted in the space back whole by restoring again', async () => {
    const { a, server, id, backup } = await oldSpace();
    const phone = newDevice();
    updateRecipe(a.store, id, pastaInput({ title: 'Mejorada' }), deps);
    deleteRecipe(a.store, id);
    syncAll(server, a);
    await restoreOn(phone, backup);
    syncAll(server, phone, a);
    expect(titles(phone.store)).toEqual([]); // As decision 0024 says: the deletion wins.
    expect(orphansIn(phone.store)).toEqual([]);
    await restoreOn(phone, backup);
    syncAll(server, phone, a);
    expect(titles(a.store)).toEqual(['Pasta con jitomate']);
  });

  it('never has half a recipe, also if the space lost an edit older than the file', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    syncAll(server, a, b);
    deleteRecipe(a.store, id);
    updateRecipe(b.store, id, pastaInput({ title: 'Editada después' }), deps);
    const backup = await openBackup(await backupOf(b.store));
    syncAll(server, a, b);
    const phone = newDevice();
    await restoreOn(phone, backup);
    syncAll(server, phone, a, b);
    for (const { store } of [phone, a, b]) {
      expect(store.getTables().recipes).toBeUndefined();
      expect(orphansIn(store)).toEqual([]);
    }
  });
});

describe('when something goes wrong', () => {
  it('changes nothing if there is no space to begin with', async () => {
    const backup = await takeBackup(await fullDevice());
    const device = await openDevice();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    device.disk.isFull = true;
    expect(await restore(device, backup)).toEqual({ status: 'failed' });
    expect(device.store.getTables()).toEqual({});
    expect(device.photos.size).toBe(0);
  });

  it('changes nothing if the photos do not fit, and leaves none behind', async () => {
    const old = await fullDevice();
    old.photos.set('photo:b', fakePhoto(2));
    addRecipe(old.store, pastaInput({ title: 'Otra', photoUri: 'photo:b' }), deps);
    const backup = await takeBackup(old);
    const device = await openDevice();
    const result = await applyRestore({
      ...device,
      backup,
      restorePhoto: async (bytes) => {
        if (device.photos.size > 0) {
          throw new Error('The disk is full');
        }
        return device.restorePhoto(bytes);
      },
    });
    expect(result.status).toBe('failed');
    expect(device.store.getTables()).toEqual({});
    expect(device.photos.size).toBe(0);
  });

  it('says so if the recipes can not be saved, and what was saved stays as it was', async () => {
    const backup = await takeBackup(await fullDevice());
    const device = await openDevice();
    addRecipe(device.store, pastaInput({ title: 'Mía' }), deps);
    await device.storage.save();
    const savedBefore = device.disk.text;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await applyRestore({
      ...device,
      backup,
      restorePhoto: async (bytes) => {
        device.disk.isFull = true;
        return device.restorePhoto(bytes);
      },
    });
    expect(result.status).toBe('notSaved');
    expect(device.disk.text).toBe(savedBefore);
    expect(titles(device.store)).toEqual(['Mía', 'Pasta con jitomate']);

    // With space again, the next save has everything.
    device.disk.isFull = false;
    await device.storage.save();
    const { store } = await openDevice(device.disk);
    expect(titles(store)).toEqual(['Mía', 'Pasta con jitomate']);
    expect(device.photos.size).toBe(1);
  });

  it('can be restored again if the app closed in the middle', async () => {
    const backup = await takeBackup(await fullDevice());
    const device = await openDevice();
    addRecipe(device.store, pastaInput({ title: 'Mía' }), deps);
    await device.storage.save();
    // The app closes once the photo is saved.
    const closed = new Promise<void>((resolve) => {
      void applyRestore({
        ...device,
        backup,
        restorePhoto: async (bytes) => {
          await device.restorePhoto(bytes);
          resolve();
          return new Promise(() => undefined);
        },
      });
    });
    await closed;
    const reopened = await openDevice(device.disk);
    expect(titles(reopened.store)).toEqual(['Mía']);
    await restore(reopened, backup);
    expect(titles(reopened.store)).toEqual(['Mía', 'Pasta con jitomate']);
  });

  it('keeps what the person did while the photos were being saved', async () => {
    const device = await fullDevice();
    const { store, id } = device;
    const backup = await takeBackup(device);
    updateRecipe(store, id, pastaInput(), deps); // Without its photo, so the file gives it.
    const edited = pastaInput({ title: 'Editada mientras', photoUri: 'photo:mine' });
    await applyRestore({
      ...device,
      backup,
      restorePhoto: async (bytes) => {
        updateRecipe(store, id, edited, deps);
        return device.restorePhoto(bytes);
      },
    });
    expect(getRecipe(store, id)).toMatchObject(edited);
    expect([...device.photos.keys()]).toEqual(['photo:a']); // Not the one that wasn't needed.
  });

  it('restores a recipe without a photo that can not be shown', async () => {
    const backup = await takeBackup(await fullDevice());
    const device = await openDevice();
    const result = await applyRestore({
      ...device,
      backup,
      restorePhoto: async () => undefined,
    });
    expect(result).toMatchObject({
      status: 'done',
      problems: [{ kind: 'photo', name: 'Pasta con jitomate' }],
    });
    expect(titles(device.store)).toEqual(['Pasta con jitomate']);
  });
});

it('never takes the lines of another recipe that have the same ids', async () => {
  const device = await fullDevice();
  const { store, id } = device;
  const { data, ...rest } = await takeBackup(device);
  const recipes = data.recipes.map((recipe) => ({ ...recipe, id: 'other-1' }));
  await restore(device, { ...rest, data: { ...data, recipes } });
  for (const recipeId of [id, 'other-1']) {
    expect(getRecipe(store, recipeId)).toMatchObject(pastaInput());
  }
});

it('gives what goes to another recipe an id of its own, the same on every device', () => {
  const ids = (id: string, from: string, to: string) => idInRecipe(id, { from, to }, () => false);
  expect(ids('x-1', 'a-1', 'a-1')).toBe('x-1');
  expect(ids('x-1', 'a-1', 'restored-1-a-1')).toBe('restored-1-x-1');
  expect(ids('restored-1-x-1', 'restored-1-a-1', 'restored-2-a-1')).toBe('restored-2-x-1');
  expect(ids('restored-1-x-1', 'restored-1-a-1', 'a-1')).toBe('x-1');
  // Added to the recipe that came back, so the first one never had it.
  expect(ids('x-1', 'restored-1-a-1', 'a-1')).toBe('restored-0-x-1');
});

it('does not let a date from the future win over real edits when joining', async () => {
  const [a, b, server] = [newDevice(), newDevice(), newServer()];
  const ahead = { newId: deps.newId, now: () => Date.UTC(2090, 0) };
  const id = addRecipe(a.store, pastaInput({ title: 'Vieja' }), ahead);
  const backup = await openBackup(await backupOf(a.store));
  await restoreOn(b, backup);
  updateRecipe(b.store, id, pastaInput({ title: 'Editada de verdad' }), deps);
  syncAll(server, b);
  const phone = newDevice();
  await restoreOn(phone, backup);
  syncAll(server, phone, b);
  expect(titles(phone.store)).toEqual(['Editada de verdad']);
  expect(titles(b.store)).toEqual(['Editada de verdad']);
});

it('takes the whole recipe of the file, also over times from a wrong clock', async () => {
  const device = await openDevice();
  const id = addRecipe(device.store, pastaInput(), deps);
  const backup = await takeBackup(device);
  const [saved] = backup.data.recipes;
  // The clock was ahead only for the times of the store, so the date looks older.
  setTime(Date.UTC(2090, 0));
  updateRecipe(device.store, id, pastaInput({ title: 'Otra', steps: ['Otro.'] }), deps);
  device.store.setCell('recipes', id, 'updatedAt', 1);
  setTime(Date.UTC(2026, 0));
  await restore(device, backup);
  expect(getRecipe(device.store, id)).toMatchObject({
    ...pastaInput(),
    updatedAt: saved?.updatedAt,
  });
});

describe('lines and steps that the space never saw', () => {
  const line = (ingredientName: string) => ({
    quantity: 1,
    unit: null,
    ingredientName,
    note: '',
    scalable: true,
  });
  const full = pastaInput({
    title: 'Completa',
    ingredients: ['x', 'y', 'ajo', 'sal'].map(line),
    steps: ['1', '2', '3', '4', '5'],
  });

  /** The space deleted a recipe that B had made longer without connection, in its backup. */
  async function longerInTheFile() {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput({ ingredients: ['x', 'y'].map(line) }), deps);
    syncAll(server, a, b);
    updateRecipe(b.store, id, full, deps);
    const dish = { weekStart: WEEK, recipeId: id, ...PLACEMENT };
    addDish(b.store, dish, deps);
    toggleFavorite(b.store, id, deps);
    const backup = await openBackup(await backupOf(b.store));
    deleteRecipe(a.store, id);
    sync(server, a);
    return { a, b, server, id, backup };
  }

  function expectWhole(...devices: Device[]) {
    for (const { store } of devices) {
      const [newId = '', ...others] = store.getRowIds('recipes');
      expect(others).toEqual([]);
      expect(getRecipe(store, newId)).toMatchObject(full);
      expect(isFavorite(store, newId)).toBe(true);
      expect(Object.values(store.getTable('menuItems'))).toMatchObject([
        { ...PLACEMENT, recipeId: newId },
      ]);
      expect(orphansIn(store)).toEqual([]);
    }
  }

  it('are still there after the device that has them syncs', async () => {
    const { a, b, server, backup } = await longerInTheFile();
    await restoreOn(a, backup);
    syncAll(server, a);
    syncAll(server, b, a);
    expectWhole(a, b);
  });

  it('are still there after a device outside the space restores the same file and joins', async () => {
    const { a, b, server, backup } = await longerInTheFile();
    await restoreOn(a, backup);
    syncAll(server, a);
    const phone = newDevice();
    await restoreOn(phone, backup);
    syncAll(server, phone, a);
    syncAll(server, b, phone, a);
    expectWhole(a, b, phone);
  });

  it('come back too if a device joins first and restores later', async () => {
    const { a, b, server, backup } = await longerInTheFile();
    const phone = newDevice();
    await restoreOn(phone, backup);
    syncAll(server, phone, a);
    expect(titles(phone.store)).toEqual([]);
    expect(orphansIn(phone.store)).toEqual([]);
    await restoreOn(phone, backup);
    syncAll(server, phone, a, b);
    for (const { store } of [phone, a, b]) {
      const [newId = ''] = store.getRowIds('recipes');
      expect(getRecipe(store, newId)).toMatchObject(full);
    }
  });
});

describe('a recipe that lost lines when two edits met', () => {
  async function broken() {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput({ steps: ['1', '2', '3'] }), deps);
    syncAll(server, a, b);
    updateRecipe(b.store, id, pastaInput({ steps: ['uno'], ingredients: [] }), deps);
    const whole = pastaInput({ title: 'Completa', steps: ['a', 'b', 'c'] });
    updateRecipe(a.store, id, whole, deps);
    const backup = await openBackup(await backupOf(a.store));
    syncAll(server, a, b);
    expect(getRecipe(a.store, id)?.steps).toEqual(['a']);
    return { a, b, server, id, whole, backup };
  }

  it('gets them back, here and on the other device, only once', async () => {
    const { a, b, server, id, whole, backup } = await broken();
    expect(actionsOf(a.store, backup)).toEqual(['repaired']);
    await restoreOn(a, backup);
    expect(actionsOf(a.store, backup)).toEqual(['same']);
    await restoreOn(a, backup);
    syncAll(server, a, b);
    for (const { store } of [a, b]) {
      expect(getRecipe(store, id)).toMatchObject(whole);
    }
  });

  it('keeps what it has that the file does not', async () => {
    const { a, id, backup } = await broken();
    const row = { recipeId: id, position: 9 };
    a.store.setRow('recipeSteps', 'mine-1', { ...row, text: 'Mío' });
    const [first = ''] = a.store.getRowIds('recipeSteps');
    a.store.setCell('recipeSteps', first, 'text', 'Cambiado');
    await restoreOn(a, backup);
    expect(getRecipe(a.store, id)?.steps).toEqual(['Cambiado', 'a', 'b', 'c', 'Mío']);
  });

  it('keeps its steps as they are if only ingredients were lost', async () => {
    const { a, id, whole, backup } = await broken();
    const texts = ['a', 'b', 'otro'];
    texts.forEach((text, position) =>
      a.store.setRow('recipeSteps', `mine-${position}`, { recipeId: id, position, text }),
    );
    a.store.getRowIds('recipeSteps').forEach((rowId) => {
      if (!rowId.startsWith('mine')) {
        a.store.delRow('recipeSteps', rowId);
      }
    });
    await restoreOn(a, backup);
    expect(getRecipe(a.store, id)).toMatchObject({
      steps: texts,
      ingredients: whole.ingredients,
    });
  });
});

describe('a recipe that lost a line that was not the last', () => {
  const saying = (...texts: string[]) => {
    const [line] = pastaInput().ingredients;
    return {
      steps: texts,
      ingredients: texts.map((ingredientName) => ({ ...line, ingredientName })),
    };
  };
  const linesOf = (store: AppStore, id: string) => {
    const { ingredients = [], steps } = getRecipe(store, id) ?? {};
    const names = ingredients.map(({ ingredientName }) => ingredientName);
    expect(names).toEqual(steps);
    return names;
  };
  const LINES = ['x', 'ajo', 'sal', 'sal', 'y'];

  /** The other device removed the first line, so each of the others moved to the row before. */
  async function shifted() {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(saying(...LINES)), deps);
    syncAll(server, a, b);
    updateRecipe(b.store, id, pastaInput(saying(...LINES.slice(1))), deps);
    updateRecipe(a.store, id, pastaInput({ title: 'Completa', ...saying(...LINES) }), deps);
    const whole = await openBackup(await backupOf(a.store));
    syncAll(server, a, b);
    expect(linesOf(a.store, id)).toEqual(LINES.slice(1));
    return { a, b, server, id, whole };
  }

  it('gets that one back in its place, and no other twice', async () => {
    const { a, b, server, id, whole } = await shifted();
    await restoreOn(a, whole);
    await restoreOn(b, whole); // Before it knows that the other one did.
    syncAll(server, a, b);
    for (const { store } of [a, b]) {
      expect(linesOf(store, id)).toEqual(LINES);
      const content = store.getMergeableContent();
      await restoreOn({ ...a, store }, whole);
      expect(store.getMergeableContent()).toEqual(content);
    }
  });

  it('gets back one of two that say the same', async () => {
    const { a, id, whole } = await shifted();
    updateRecipe(a.store, id, pastaInput(saying('sal')), deps);
    a.store.setCell('recipes', id, 'updatedAt', whole.data.recipes[0]?.updatedAt ?? 0);
    await restoreOn(a, whole);
    expect(linesOf(a.store, id)).toEqual(LINES);
  });

  it.each([
    ['in order', [0, 1]],
    ['the other way round', [1, 0]],
  ])('is whole from backups before and after it was repaired: %s', async (_name, order) => {
    const { a, id, whole } = await shifted();
    await restoreOn(a, whole);
    const repaired = await openBackup(await backupOf(a.store));
    const phone = newDevice();
    for (const index of order) {
      await restoreOn(phone, index === 0 ? whole : repaired);
    }
    expect(linesOf(phone.store, id)).toEqual(LINES);
  });

  it('keeps a line added after it came back, on another phone and here again', async () => {
    const a = newDevice();
    const id = addRecipe(a.store, pastaInput(saying('x', 'y')), deps);
    const first = await openBackup(await backupOf(a.store));
    const phone = newDevice();
    await restoreOn(phone, first);
    deleteRecipe(a.store, id);
    await restoreOn(a, first);
    const [newId = ''] = a.store.getRowIds('recipes');
    updateRecipe(a.store, newId, pastaInput(saying('x', 'y', 'nuevo')), deps);
    await restoreOn(phone, await openBackup(await backupOf(a.store)));
    expect(linesOf(phone.store, id)).toEqual(['x', 'y', 'nuevo']);
    await restoreOn(a, await openBackup(await backupOf(phone.store)));
    expect(a.store.getRowIds('recipes')).toEqual([newId]);
    expect(linesOf(a.store, newId)).toEqual(['x', 'y', 'nuevo']);
  });
});

describe('a backup from before a deletion and one from after it came back', () => {
  async function twoBackups() {
    const device = await fullDevice();
    const first = await takeBackup(device);
    deleteRecipe(device.store, device.id);
    await restore(device, first);
    const [newId = ''] = device.store.getRowIds('recipes');
    const last = pastaInput({ title: 'La última', steps: ['Uno.', 'Dos.', 'Tres.'] });
    updateRecipe(device.store, newId, last, deps);
    return { first, second: await takeBackup(device), last };
  }

  it.each([
    ['in order', [0, 1]],
    ['the other way round', [1, 0]],
    ['more than once', [0, 1, 0, 1]],
  ])('give the recipe once, as it was last: %s', async (_name, order) => {
    const { first, second, last } = await twoBackups();
    const phone = await openDevice();
    for (const index of order) {
      await restore(phone, index === 0 ? first : second);
    }
    const [id = '', ...others] = phone.store.getRowIds('recipes');
    expect(others).toEqual([]);
    expect(getRecipe(phone.store, id)).toMatchObject(last);
  });

  it('give both if the file has both, each with its own edits', async () => {
    const { first, second } = await twoBackups();
    const recipes = [...first.data.recipes, ...second.data.recipes];
    const both = { ...second, data: { ...second.data, recipes } };
    const old = await openDevice();
    await restore(old, second); // Here only the one that came back.
    const { store } = old;
    await restore(old, both);
    await restore(old, both);
    expect(titles(store).sort()).toEqual(['La última', 'Pasta con jitomate']);
  });
});

it('does not swap two versions of a deleted recipe when restored again', async () => {
  const phone = await openDevice();
  const id = addRecipe(phone.store, pastaInput({ title: 'Primera' }), deps);
  const first = await takeBackup(phone);
  deleteRecipe(phone.store, id);
  await restore(phone, first);
  const [newId = ''] = phone.store.getRowIds('recipes');
  updateRecipe(phone.store, newId, pastaInput({ title: 'Segunda' }), deps);
  const second = await takeBackup(phone);
  deleteRecipe(phone.store, newId);
  const recipes = [...first.data.recipes, ...second.data.recipes];
  const both = { ...second, data: { ...second.data, recipes } };
  await restore(phone, both);
  const content = phone.store.getMergeableContent();
  for (let count = 0; count < 2; count++) {
    expect(actionsOf(phone.store, both)).toEqual(['same', 'same']);
    await restore(phone, both);
  }
  expect(phone.store.getMergeableContent()).toEqual(content);
  expect(titles(phone.store).sort()).toEqual(['Primera', 'Segunda']);
});

it('does not bring back half a dish that was taken off the menu', async () => {
  const [a, b, server] = [newDevice(), newDevice(), newServer()];
  const id = addRecipe(a.store, pastaInput(), deps);
  addDish(a.store, { weekStart: WEEK, recipeId: id, ...PLACEMENT }, deps);
  syncAll(server, a, b);
  a.store.getRowIds('menuItems').forEach((dishId) => removeDish(a.store, dishId));
  // Made later by a device that doesn't know it yet.
  const backup = await openBackup(await backupOf(b.store));
  await restoreOn(a, backup);
  expect(a.store.getRowIds('menuItems')).toEqual([]);
});

it('does not plan again the dish of a recipe that was deleted here and comes back', async () => {
  const device = await openDevice();
  const id = addRecipe(device.store, pastaInput(), deps);
  addDish(device.store, { weekStart: WEEK, recipeId: id, ...PLACEMENT }, deps);
  const backup = await takeBackup(device);
  deleteRecipe(device.store, id);
  await restore(device, backup);
  expect(titles(device.store)).toEqual(['Pasta con jitomate']);
  expect(device.store.getRowIds('menuItems')).toEqual([]);
});

it('never deletes nor replaces a photo of this device', async () => {
  const old = await fullDevice();
  await old.storage.save();
  const device = await openDevice(old.disk);
  device.photos.set('photo:new', fakePhoto(9));
  updateRecipe(device.store, old.id, pastaInput({ photoUri: 'photo:new' }), deps);
  updateRecipe(old.store, old.id, pastaInput({ title: 'Otra', photoUri: 'photo:a' }), deps);
  await restore(device, await takeBackup(old));
  expect(getRecipe(device.store, old.id)).toMatchObject({ title: 'Otra', photoUri: 'photo:new' });
  expect([...device.photos.values()]).toEqual([fakePhoto(9)]);
});

describe('recently deleted recipes', () => {
  const mark = (store: AppStore, id: string) => moveToRecentlyDeleted(store, id, now);
  const deletedIn = (store: AppStore) =>
    deletedRecipesFromTable(store.getTable('recipes')).map(({ id }) => id);
  const countsOf = (store: AppStore, { data }: OpenBackup) =>
    summarizeRestore(store, planRestore(store, data), data, now()).counts;

  it('go in the copy, and back to where they were, with everything', async () => {
    const old = await fullDevice();
    mark(old.store, old.id);
    const { deletedAt } = old.store.getRow('recipes', old.id);
    const backup = await takeBackup(old);
    // Its place in the menu doesn't, as it doesn't show.
    expect(backup.data.weeks).toMatchObject([{ dishes: [] }]);
    const device = await openDevice();
    expect(countsOf(device.store, backup)).toMatchObject({ new: 0, recentlyDeleted: 1, photos: 1 });
    await restore(device, backup);
    expect(deletedIn(device.store)).toEqual([old.id]);
    expect(device.store.getCell('recipes', old.id, 'deletedAt')).toBe(deletedAt);
    expect([...device.photos.values()]).toEqual([fakePhoto(1)]);
    recoverRecipe(device.store, old.id);
    expect(getRecipe(device.store, old.id)).toMatchObject({ steps: pastaInput().steps });
    expect(isFavorite(device.store, old.id)).toBe(true);
  });

  it('reach other devices only if they change something here', async () => {
    const device = await fullDevice();
    const { store } = device;
    mark(store, device.id);
    const { data } = await takeBackup(device);
    const summary = (at: AppStore) => summarizeRestore(at, planRestore(at, data), data, now());
    expect(summary(store)).toMatchObject({
      counts: { recentlyDeleted: 1 },
      reachesOtherDevices: false,
      hasChanges: false,
    });
    // Without its photo here, only the photo is added, which doesn't sync.
    store.setCell('recipes', device.id, 'photoUri', '');
    expect(summary(store)).toMatchObject({ reachesOtherDevices: false, hasChanges: true });
    expect(summary((await openDevice()).store)).toMatchObject({ reachesOtherDevices: true });
  });

  it('never delete one that is here', async () => {
    const device = await fullDevice();
    mark(device.store, device.id);
    const backup = await takeBackup(device);
    recoverRecipe(device.store, device.id);
    const content = device.store.getMergeableContent();
    await restore(device, backup);
    expect(device.store.getMergeableContent()).toEqual(content);
  });

  it.each(['same', 'update', 'newerHere'])(
    'are recovered if the copy has them (%s)',
    async (kind) => {
      const device = await fullDevice();
      const { store, id } = device;
      const edit = (title: string) =>
        updateRecipe(store, id, pastaInput({ title, photoUri: 'photo:a' }), deps);
      const other = await openDevice(device.disk);
      if (kind === 'update') {
        updateRecipe(other.store, id, pastaInput({ title: 'De la copia', photoUri: 'x' }), deps);
      }
      const backup = await takeBackup(other);
      if (kind === 'newerHere') {
        edit('De aquí');
      }
      mark(store, id);
      expect(actionsOf(store, backup)).toEqual([kind]);
      expect(countsOf(store, backup)).toMatchObject({
        comesBack: 1,
        [kind]: 0,
        recentlyDeleted: 0,
      });
      await restore(device, backup);
      const title = { same: 'Pasta con jitomate', update: 'De la copia', newerHere: 'De aquí' }[
        kind
      ];
      expect(getRecipe(store, id)?.title).toBe(title);
      expect(store.getRowIds('recipes')).toEqual([id]);
      expect(store.getCell('recipes', id, 'photoUri')).toBe('photo:a');
      // And the second time there is nothing to do.
      expect(
        summarizeRestore(store, planRestore(store, backup.data), backup.data, now()),
      ).toMatchObject({ hasChanges: false });
    },
  );

  it('recovered by a restore, come back on the other devices too', async () => {
    const [a, b, server] = [newDevice(), newDevice(), newServer()];
    const id = addRecipe(a.store, pastaInput(), deps);
    const backup = await openBackup(await backupOf(a.store));
    mark(a.store, id);
    syncAll(server, a, b);
    await restoreOn(b, backup);
    syncAll(server, a, b);
    expect(hasRecipe(a.store, id)).toBe(true);
    expectEqualContent(a.relay, b.relay, server);
  });

  it('deleted for good here, go back to be recovered, and not twice', async () => {
    const device = await fullDevice();
    mark(device.store, device.id);
    const backup = await takeBackup(device);
    deleteRecipe(device.store, device.id);
    await restore(device, backup);
    await restore(device, backup);
    expect(deletedIn(device.store)).toEqual([`restored-1-${device.id}`]);
  });

  it('do not include a sample that nobody edited', async () => {
    const device = await openDevice();
    addSampleRecipes(device.store);
    const backup = await takeBackup(device);
    mark(device.store, SAMPLE_IDS[0]);
    expect(countsOf(device.store, backup)).toMatchObject({ comesBack: 0, deletedSample: 1 });
    await restore(device, backup);
    expect(hasRecipe(device.store, SAMPLE_IDS[0])).toBe(false);
  });

  it('do not take the place of a week that looks empty', async () => {
    const device = await fullDevice();
    const other = await openDevice();
    const dish = addRecipe(other.store, pastaInput({ title: 'Sopa' }), deps);
    addDish(other.store, { weekStart: WEEK, recipeId: dish, ...PLACEMENT }, deps);
    const backup = await takeBackup(other);
    device.store.delTable('groceryItems');
    expect(countsOf(device.store, backup).weeks).toBe(0);
    mark(device.store, device.id);
    expect(countsOf(device.store, backup).weeks).toBe(1);
  });
});

/** How many times each line or step is in a recipe, by what it says. */
function countLines(texts: readonly string[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  texts.forEach((text) => counts.set(text, (counts.get(text) ?? 0) + 1));
  return counts;
}

/**
 * Three devices of people who do anything, and make and restore backups. A recipe that
 * came back must keep all that it had until somebody edits or deletes it, and no restore
 * may leave a line twice.
 */
it('keeps every line of what came back, once, whatever others do', async () => {
  let cameBack = 0;
  let repaired = 0;
  for (let seed = 1; seed <= 75; seed++) {
    resetClock();
    const random = randomFrom(seed);
    const person = createRandomPerson(random);
    const server = newServer();
    const devices = [newDevice(), newDevice(), newDevice()];
    const backups: OpenBackup[] = [];
    const restored = new Map<string, BackupRecipe>();
    let lines = 0;
    /** What it had without some lines, and a new one, which is never like another, anywhere in it. */
    const changeSteps = (steps: readonly string[]) => {
      const kept = steps.filter(() => random(4) > 0);
      kept.splice(random(kept.length + 1), 0, `línea ${++lines}`);
      return kept;
    };
    for (let step = 0; step < 60; step++) {
      const device = devices[random(3)] ?? newDevice();
      const action = random(12);
      const backup = action === 11 ? backups.at(-1) : backups[random(backups.length)];
      if (action < 7) {
        person.act(device);
      } else if (action === 7) {
        sync(server, device);
      } else if (action === 8) {
        // With something new, which the others don't know until this device syncs.
        const ids = device.store
          .getRowIds('recipes')
          .filter((id) => !id.startsWith(MOCK_ID_PREFIX) && hasRecipe(device.store, id));
        const id = ids[random(ids.length)] ?? '';
        const other = devices[random(3)] ?? device;
        const isMet = other !== device && random(2) === 0;
        if (isMet) {
          // Another person takes lines off the same one before they sync.
          syncAll(server, ...devices);
          const { steps = [] } = getRecipe(other.store, id) ?? {};
          updateRecipe(other.store, id, pastaInput({ steps: steps.slice(1) }), deps);
        }
        const { steps = [] } = getRecipe(device.store, id) ?? {};
        const edited = isMet ? steps : changeSteps(changeSteps(steps));
        updateRecipe(device.store, id, pastaInput({ title: `s${step}`, steps: edited }), deps);
        backups.push(await openBackup(await backupOf(device.store)));
        if (isMet) {
          syncAll(server, ...devices);
        }
      } else if (action === 9) {
        await reopen(device);
      } else if (backup !== undefined) {
        if (action === 11) {
          // What backups are for: something is deleted, everywhere, and then missed.
          const [last] = [...backup.data.recipes]
            .filter((recipe) => device.store.hasRow('recipes', recipe.id))
            .sort((a, b) => b.updatedAt - a.updatedAt);
          const id = last?.id ?? '';
          deleteRecipe(device.store, id);
          person.deletedRecipes.add(id);
          sync(server, device);
        }
        const { recipes } = planRestore(device.store, backup.data);
        const before = device.store.getRowIds('recipes');
        // Also those of a recipe recently deleted.
        const stepsHere = (id: string) =>
          Object.values(device.store.getTable('recipeSteps'))
            .filter(({ recipeId }) => recipeId === id)
            .map(({ text }) => text);
        const stepsBefore = recipes.map(({ id }) => countLines(stepsHere(id)));
        await restoreOn(device, backup);
        expect(device.store.getRowIds('recipes')).toEqual(expect.arrayContaining(before));
        recipes.forEach(({ id, recipe, action }, index) => {
          repaired += action === 'repaired' ? 1 : 0;
          const inFile = countLines(recipe.steps.map(({ text }) => text));
          const doubled = [...countLines(stepsHere(id))].filter(
            ([text, count]) =>
              count > Math.max(stepsBefore[index]?.get(text) ?? 0, inFile.get(text) ?? 0),
          );
          expect([seed, action, doubled]).toEqual([seed, action, []]);
        });
        recipes
          .filter((planned) => planned.action === 'comesBack')
          .forEach(({ id, recipe }) => restored.set(id, recipe));
      }
    }
    syncAll(server, ...devices);
    syncAll(server, ...devices);
    expectEqualContent(...devices.map(({ relay }) => relay));
    for (const { store } of devices) {
      expect(orphansIn(store)).toEqual([]);
      expect(titles(store)).not.toContain('');
      for (const [id, { updatedAt, steps, ingredients }] of restored) {
        const recipe = getRecipe(store, id);
        if (recipe === undefined && isRecentlyDeleted(store, id)) {
          continue;
        }
        if (recipe === undefined) {
          expect(person.deletedRecipes).toContain(id);
        } else if (recipe.updatedAt === updatedAt) {
          cameBack++;
          expect([seed, recipe.steps]).toEqual([
            seed,
            expect.arrayContaining(steps.map(({ text }) => text)),
          ]);
          expect(recipe.ingredients.length).toBeGreaterThanOrEqual(ingredients.length);
        }
      }
    }
  }
  // Or it proves nothing.
  expect(cameBack).toBeGreaterThan(30);
  expect(repaired).toBeGreaterThan(10);
});

it('restores what has a date from the future so that it syncs now', async () => {
  const old = await openDevice();
  addRecipe(old.store, pastaInput(), { newId: deps.newId, now: () => Date.UTC(2090, 0) });
  const backup = await takeBackup(old);
  const [a, b, server] = [newDevice(), newDevice(), newServer()];
  setTime(Date.UTC(2026, 0));
  await restoreOn(a, backup);
  syncAll(server, a, b);
  expect(titles(b.store)).toEqual(['Pasta con jitomate']);
});

it('ends equal on two devices that restored versions with the same time', async () => {
  // A date from the future says nothing, so both versions get the oldest time.
  let time = Date.UTC(2090, 0);
  const wrongClock = { newId: deps.newId, now: () => ++time };
  const old = await openDevice();
  const id = addRecipe(old.store, pastaInput({ title: 'Primera', steps: ['1'] }), wrongClock);
  toggleFavorite(old.store, id, wrongClock);
  const backups = [await takeBackup(old)];
  updateRecipe(old.store, id, pastaInput({ title: 'Segunda', steps: ['2'] }), wrongClock);
  toggleFavorite(old.store, id, wrongClock);
  toggleFavorite(old.store, id, wrongClock);
  backups.push(await takeBackup(old));
  setTime(Date.UTC(2026, 0));
  const [a, b, server] = [newDevice(), newDevice(), newServer()];
  for (const [index, device] of [a, b].entries()) {
    const backup = backups[index];
    if (backup !== undefined) {
      await restoreOn(device, backup);
    }
  }
  syncAll(server, a, b);
  expectEqualContent(a.relay, b.relay);
  // One of the two, and not something of each.
  expect([
    ['Primera', '1'],
    ['Segunda', '2'],
  ]).toContainEqual([getRecipe(a.store, id)?.title, getRecipe(a.store, id)?.steps.join()]);
});

describe('a photo that is only in the cloud', () => {
  const CLOUD = 'cccccccc-1111-4111-8111-111111111111';
  async function openWithCloudPhoto() {
    const device = await openDevice();
    const id = addRecipe(device.store, pastaInput({ title: 'Mole' }), deps);
    device.store.setRow('recipePhotos', CLOUD, { recipeId: id, pickedAt: now(), replacedAt: null });
    device.store.setRow('photoPlaces', CLOUD, { space: SPACE });
    return { device, id };
  }

  it('is named by the backup, which can not have it', async () => {
    const { device } = await openWithCloudPhoto();
    const make = (spaceId?: string) =>
      writeBackup({ ...device, spaceId, write: async () => undefined, now });
    expect((await make(SPACE)).problems).toEqual([{ kind: 'cloudPhoto', name: 'Mole' }]);
    // Nor after leaving the space, and then nothing can bring it.
    expect((await make()).problems).toEqual([{ kind: 'leftPhoto', name: 'Mole' }]);
  });

  it('counts as one that the recipe has when a backup is restored', async () => {
    const { device, id } = await openWithCloudPhoto();
    const backup = await takeBackup(device);
    const photoUrl = 'https://x.test/old.jpg';
    const recipes = backup.data.recipes.map((recipe) => ({ ...recipe, photoUrl }));
    const old: OpenBackup = { ...backup, data: { ...backup.data, recipes } };
    await applyRestore({ ...device, backup: old, spaceId: SPACE, now });
    expect(device.store.getCell('recipes', id, 'photoUri')).toBe('');
    // Out of that space the recipe has none.
    await applyRestore({ ...device, backup: old, now });
    expect(device.store.getCell('recipes', id, 'photoUri')).toBe(photoUrl);
  });
});
