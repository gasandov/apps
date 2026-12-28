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
import { orphansIn, pastaInput, SAMPLE_IDS } from '@/store/__tests__/helpers';
import {
  deps,
  type Device,
  expectEqualContent,
  newDevice,
  newServer,
  now,
  reopen,
  resetClock,
  setTime,
  sync,
  syncAll,
  WEEK,
} from '@/store/__tests__/sync-helpers';
import type { AppStore } from '@/store/create-store';

import { applyRestore } from '../apply-restore';
import type { OpenBackup } from '../read-backup';
import { idToRestore, planRestore } from '../restore-plan';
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
    merge: async <Merged>(merge: () => Promise<Merged>) => merge(),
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
    expect([...old.photos.values()]).toEqual([fakePhoto(1)]);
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

it('finds the next id that was never deleted', () => {
  const taken = new Set(['a-1', 'restored-1-a-1']);
  expect(idToRestore('b-1', (id) => taken.has(id))).toBe('b-1');
  expect(idToRestore('a-1', (id) => taken.has(id))).toBe('restored-2-a-1');
  expect(idToRestore('restored-1-a-1', (id) => taken.has(id))).toBe('restored-2-a-1');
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
