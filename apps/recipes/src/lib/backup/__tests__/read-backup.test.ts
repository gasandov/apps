import { createAppStore } from '@/store/create-store';
import { addExtraItem } from '@/store/grocery';
import { addDish, setMealOut } from '@/store/menus';
import { addChatMessage } from '@/store/chef-chat';
import { addRecipe, getRecipe, toggleFavorite } from '@/store/recipes';
import { pastaInput } from '@/store/__tests__/helpers';
import {
  addPrivateData,
  deps,
  newDevice,
  now,
  PRIVATE,
  resetClock,
  WEEK,
} from '@/store/__tests__/sync-helpers';

import { BACKUP_LIMITS, type BackupLimits } from '../limits';
import { readBackup } from '../read-backup';
import { writeBackup } from '../write-backup';
import {
  backupOf,
  fakePhoto,
  memoryFile,
  openBackup,
  PACKED_BY_OTHERS,
  sourceOf,
  zipOf,
} from './backup-helpers';

jest.mock('@/lib/uuid', () => ({}));

beforeEach(resetClock);

const line = {
  id: 'line-1',
  quantity: 1,
  unit: 'g',
  ingredientName: 'sal',
  note: '',
  scalable: true,
};
const recipe = (id: string, changes: object = {}) => ({
  id,
  title: `Receta ${id}`,
  baseServings: 4,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  ingredients: [line],
  steps: [{ id: 'step-1', text: 'Mezcla.' }],
  ...changes,
});
const jsonOf = (content: object) =>
  JSON.stringify({ format: 'recipes-backup', version: 1, recipes: [], ...content });
const readFiles = async (files: Parameters<typeof zipOf>[0]) =>
  readBackup(sourceOf(await zipOf(files)));
const readJson = (json: string) => readFiles({ 'recetas.json': json });

/** What is left of these recipes, and what was reported. */
async function readRecipes(...recipes: unknown[]) {
  const reading = await readJson(jsonOf({ recipes }));
  if (!reading.ok) {
    throw new Error(reading.problem);
  }
  const { data, problems } = reading.backup;
  return { ids: data.recipes.map(({ id }) => id), data, problems };
}

describe('a round trip', () => {
  it('keeps the recipes, favorites, photos, menu and extras, in the same order', async () => {
    const store = createAppStore(undefined, now);
    const id = addRecipe(store, pastaInput({ photoUri: 'photo:a', sourceType: 'voice' }), deps);
    addRecipe(store, pastaInput({ title: 'Otra', photoUri: 'https://x.mx/a.jpg' }), deps);
    toggleFavorite(store, id, deps);
    const placement = { day: 1, meal: 'lunch', course: 'main', servings: 2, days: 2 } as const;
    addDish(store, { weekStart: WEEK, recipeId: id, ...placement }, deps);
    setMealOut(store, WEEK, 5, 'dinner', true);
    addExtraItem(store, WEEK, { name: 'servilletas', quantity: 2, unit: 'piece' }, deps);

    const { data, problems, loadPhoto } = await openBackup(
      await backupOf(store, async () => fakePhoto(9)),
    );
    expect(problems).toEqual([]);
    const [first, second] = data.recipes;
    const { photoUri, ...saved } = getRecipe(store, id) ?? pastaInput();
    expect(first).toMatchObject({
      ...saved,
      photo: 'fotos/pasta-con-jitomate-1.jpg',
      favoriteAt: store.getCell('favorites', id, 'createdAt'),
      steps: saved.steps.map((text) => ({ text })),
    });
    expect(second).toMatchObject({ title: 'Otra', photoUrl: 'https://x.mx/a.jpg' });
    expect(await loadPhoto(first?.photo ?? '')).toEqual(fakePhoto(9));
    expect(data.weeks).toMatchObject([
      {
        weekStart: WEEK,
        dishes: [{ recipeId: id, ...placement }],
        mealsOut: [{ day: 5, meal: 'dinner' }],
        extras: [{ name: 'servilletas', quantity: 2, unit: 'piece', checked: false }],
      },
    ]);
  });

  it('has nothing that belongs to the device', async () => {
    const device = newDevice();
    addPrivateData(device, addRecipe(device.store, pastaInput(), deps));
    addChatMessage(device.store, { role: 'user', content: PRIVATE }, deps);
    const { data } = await openBackup(await backupOf(device.store));
    expect(data.recipes).toHaveLength(1);
    expect(JSON.stringify(data)).not.toMatch(/PRIVATE|mock-|dark|photo:/);
  });

  it('leaves out photos that are missing, damaged or can not be read, and goes on', async () => {
    const store = createAppStore(undefined, now);
    for (const name of ['missing', 'damaged', 'failing', 'huge', 'fine']) {
      addRecipe(store, pastaInput({ title: name, photoUri: `photo:${name}` }), deps);
    }
    const file = memoryFile();
    const photos = new Map([
      ['photo:damaged', new Uint8Array(50)],
      ['photo:huge', fakePhoto(1, { width: 60_000 })],
      ['photo:fine', fakePhoto()],
    ]);
    const { problems, ...counts } = await writeBackup({
      store,
      write: file.write,
      readPhoto: async (uri) => {
        if (uri === 'photo:failing') {
          throw new Error('The disk failed');
        }
        return photos.get(uri);
      },
    });
    expect(counts).toEqual({ recipes: 5, recentlyDeleted: 0, photos: 1 });
    expect(problems.map(({ kind, name }) => `${kind} ${name}`)).toEqual([
      'photo missing',
      'photo damaged',
      'photo failing',
      'photo huge',
    ]);
    const { data } = await openBackup(file.bytes());
    expect(data.recipes.map(({ photo }) => photo !== undefined)).toEqual([
      ...Array(4).fill(false),
      true,
    ]);
  });

  it('says which recipes could not be restored', async () => {
    const store = createAppStore(undefined, now);
    const id = addRecipe(store, pastaInput({ title: 'Rota' }), deps);
    store.setCell('recipes', id, 'baseServings', 0);
    store.setCell('recipes', id, 'createdAt', 1e300);
    const { problems } = await writeBackup({
      store,
      readPhoto: async () => undefined,
      write: memoryFile().write,
    });
    expect(problems).toEqual([{ kind: 'recipe', name: 'Rota' }]);
  });
});

describe('a file that is not a good backup', () => {
  it('is refused, and says why', async () => {
    const good = await zipOf({ 'recetas.json': jsonOf({ recipes: [recipe('id-1')] }) });
    const flipped = good.slice();
    flipped[60] = (flipped[60] ?? 0) ^ 1;
    const readBytes = (bytes: Uint8Array<ArrayBuffer>) => readBackup(sourceOf(bytes));
    const readings = {
      empty: await readBytes(new Uint8Array(0)),
      photo: await readBytes(fakePhoto()),
      otherZip: await readFiles({ 'notas.txt': 'hola' }),
      otherJson: await readJson('{"format":"other","version":1,"recipes":[]}'),
      notJson: await readJson('{"format":'),
      noRecipes: await readJson(jsonOf({ recipes: 'none' })),
      list: await readJson('[]'),
      cutBeforeTheEnd: await readBytes(good.slice(0, 80)),
      flipped: await readBytes(flipped),
      newer: await readJson(jsonOf({ version: 2 })),
      tooManyRows: await readJson(jsonOf({ recipes: Array(500_001).fill(0) })),
    };
    const problems = Object.entries(readings).map(([name, reading]) => [
      name,
      reading.ok ? 'ok' : reading.problem,
    ]);
    expect(Object.fromEntries(problems)).toEqual({
      empty: 'notBackup',
      photo: 'notBackup',
      otherZip: 'notBackup',
      otherJson: 'notBackup',
      notJson: 'notBackup',
      noRecipes: 'notBackup',
      list: 'notBackup',
      cutBeforeTheEnd: 'damaged',
      flipped: 'damaged',
      newer: 'newerVersion',
      tooManyRows: 'tooBig',
    });
  });

  it('counts as damaged if it can not be read', async () => {
    const source = { size: 1000, read: () => Promise.reject(new Error('The file is gone')) };
    expect(await readBackup(source)).toEqual({ ok: false, problem: 'damaged' });
  });

  it('still gives its recipes if it was cut after them', async () => {
    const store = createAppStore(undefined, now);
    for (const title of ['Una', 'Dos']) {
      addRecipe(store, pastaInput({ title, photoUri: `photo:${title}` }), deps);
    }
    const whole = await backupOf(store, async () => fakePhoto(1, { bytes: 5000 }));
    const { data, isCut, problems } = await openBackup(whole.slice(0, whole.length - 2000));
    expect(isCut).toBe(true);
    expect(data.recipes.map(({ title, photo }) => [title, photo !== undefined])).toEqual([
      ['Una', true],
      ['Dos', false],
    ]);
    expect(problems).toEqual([{ kind: 'photo', name: 'Dos' }]);
  });

  it('still works if it was unpacked and packed again inside a folder', async () => {
    const reading = await readFiles({
      '__MACOSX/recetas/._recetas.json': 'x',
      'recetas/recetas.json': jsonOf({ recipes: [recipe('id-1', { photo: 'fotos/a.jpg' })] }),
      'recetas/fotos/a.jpg': fakePhoto(),
    });
    expect(reading).toMatchObject({
      ok: true,
      backup: { problems: [], data: { recipes: [{ photo: 'fotos/a.jpg' }] } },
    });
  });
});

describe('a backup packed by another program', () => {
  it.each(['ditto', 'comments', 'zip64'] as const)('is read whole: %s', async (name) => {
    const { data, problems, isCut, loadPhoto } = await openBackup(
      new Uint8Array(PACKED_BY_OTHERS[name]),
    );
    expect(isCut).toBe(false);
    expect(problems).toEqual([]);
    expect(data.recipes).toMatchObject([{ title: 'Sopa', photo: 'fotos/a.jpg' }]);
    expect(await loadPhoto('fotos/a.jpg')).toHaveLength(60);
  });

  it.each(['', 'recetas\\'])('may separate folders as Windows does: "%s"', async (folder) => {
    const reading = await readFiles({
      [`${folder}recetas.json`]: jsonOf({ recipes: [recipe('id-1', { photo: 'fotos/a.jpg' })] }),
      [`${folder}fotos\\a.jpg`]: fakePhoto(),
    });
    expect(reading).toMatchObject({
      ok: true,
      backup: { problems: [], data: { recipes: [{ photo: 'fotos/a.jpg' }] } },
    });
  });

  it('may already be unpacked: then only its photos are missing', async () => {
    const json = jsonOf({ recipes: [recipe('id-1', { photo: 'fotos/a.jpg' }), recipe('id-2')] });
    const { data, problems } = await openBackup(new Uint8Array(Buffer.from(json)));
    expect(data.recipes.map(({ id, photo }) => [id, photo])).toEqual([
      ['id-1', undefined],
      ['id-2', undefined],
    ]);
    expect(problems).toEqual([{ kind: 'photo', name: 'Receta id-1' }]);
  });
});

describe('a recetas.json saved by an editor', () => {
  const json = jsonOf({ recipes: [recipe('id-1')] });
  it.each([
    ['the mark of its encoding', '\uFEFF'],
    ['blank lines', '\r\n\n  \t'],
    ['both', '\uFEFF\n\n'],
  ])('may start with %s, by itself or in the ZIP', async (_name, start) => {
    const bytes = new Uint8Array(Buffer.from(start + json));
    for (const reading of [await readBackup(sourceOf(bytes)), await readJson(start + json)]) {
      expect(reading).toMatchObject({ ok: true, backup: { data: { recipes: [{ id: 'id-1' }] } } });
    }
  });
});

describe('the limits', () => {
  /** Two recipes with a photo of 5,000 bytes each. */
  function twoRecipes() {
    const store = createAppStore(undefined, now);
    for (const title of ['Una', 'Dos']) {
      addRecipe(store, pastaInput({ title, photoUri: `photo:${title}` }), deps);
    }
    return store;
  }
  async function writeWith(limits: Partial<BackupLimits>) {
    const file = memoryFile();
    const result = await writeBackup({
      store: twoRecipes(),
      readPhoto: async () => fakePhoto(1, { bytes: 5000 }),
      write: file.write,
      limits: { ...BACKUP_LIMITS, ...limits },
    });
    return { ...result, bytes: file.bytes() };
  }

  it.each(['textBytes', 'textLists', 'rows'] as const)(
    'refuses to make a backup that could not be read: %s',
    async (limit) => {
      await expect(writeWith({ [limit]: 3 })).rejects.toThrow('more recipes');
    },
  );

  it.each([{ totalBytes: 12_000 }, { entries: 2 }])(
    'leaves out the photos that do not fit: %p',
    async (limits) => {
      const { recipes, photos, problems } = await writeWith(limits);
      expect({ recipes, photos, problems }).toEqual({
        recipes: 2,
        photos: 1,
        problems: [{ kind: 'photo', name: 'Dos' }],
      });
    },
  );

  it.each([{ totalBytes: 9000 }, { textBytes: 100 }, { textLists: 3 }])(
    'refuses to read more than %p',
    async (limits) => {
      const { bytes } = await writeWith({});
      const reading = await readBackup(sourceOf(bytes), { ...BACKUP_LIMITS, ...limits });
      expect(reading).toEqual({ ok: false, problem: 'tooBig' });
    },
  );
});

describe('what is wrong inside a backup', () => {
  it('loses only the recipes that are damaged', async () => {
    const { ids, problems } = await readRecipes(
      recipe('id-1'),
      'text',
      null,
      recipe('id-title', { title: 7 }),
      recipe('id-blank', { title: ' ' }),
      recipe('id-servings', { baseServings: '4' }),
      recipe('id-none', { baseServings: -1 }),
      recipe('id-unit', { ingredients: [{ ...line, unit: 'parsec' }] }),
      recipe('id-line', { ingredients: [null] }),
      recipe('id-steps', { steps: { length: 3 } }),
      recipe('mock-1'),
      recipe('constructor'),
      recipe('__proto__'),
      recipe('../id-1'),
      recipe('id-2'),
    );
    expect(ids).toEqual(['id-1', 'id-2']);
    expect(problems).toHaveLength(13);
    expect(problems).toContainEqual({ kind: 'recipe', name: 'Receta id-unit' });
  });

  it('keeps the most recent of a recipe that is twice', async () => {
    const newer = recipe('id-1', { title: 'Nueva', updatedAt: '2026-05-01T00:00:00.000Z' });
    const { data, problems } = await readRecipes(recipe('id-1'), newer, recipe('id-1'));
    expect(data.recipes.map(({ title }) => title)).toEqual(['Nueva']);
    expect(problems.map(({ kind }) => kind)).toEqual(['duplicate', 'duplicate']);
  });

  it('does not take a recently deleted recipe for a normal one', async () => {
    const deletedAt = '2026-12-01T00:00:00.000Z';
    const { data, problems } = await readRecipes(
      recipe('id-1'),
      recipe('id-2', { deletedAt }),
      recipe('id-3', { deletedAt: 'soon' }),
      recipe('id-4', { deletedAt: null }),
    );
    expect(data.recipes.map((one) => one.deletedAt)).toEqual([
      undefined,
      Date.parse(deletedAt),
      1,
      undefined,
    ]);
    expect(problems).toEqual([]);
  });

  it('takes a date that makes no sense as the oldest', async () => {
    const { data } = await readRecipes(recipe('id-1', { updatedAt: 'soon', createdAt: 5 }));
    expect(data.recipes).toMatchObject([{ updatedAt: 0, createdAt: 0 }]);
  });

  it('never keeps a link that is not to the web', async () => {
    const { data } = await readRecipes(
      recipe('id-1', { sourceUrl: 'javascript:alert(1)', photoUrl: 'file:///etc/passwd' }),
    );
    expect(data.recipes[0]?.sourceUrl).toBe('');
    expect(data.recipes[0]?.photoUrl).toBeUndefined();
  });

  it('leaves out photos that are not pictures, are too large or point somewhere else', async () => {
    const photos = {
      'fotos/text.jpg': 'not a picture',
      'fotos/huge.jpg': fakePhoto(1, { width: 65_000, height: 65_000 }),
      'fotos/heavy.jpg': fakePhoto(1, { bytes: 10 * 1024 ** 2 + 1 }),
      '../../recipes.db': fakePhoto(),
    };
    const paths = [...Object.keys(photos).slice(0, 3), '../recipes.db', '/etc/passwd', 'photo:a'];
    const recipes = paths.map((photo, index) => recipe(`id-${index}`, { photo }));
    const reading = await readFiles({ 'recetas.json': jsonOf({ recipes }), ...photos });
    expect(reading).toMatchObject({ ok: true, backup: { problems: { length: paths.length } } });
    expect(reading.ok && reading.backup.data.recipes.every(({ photo }) => !photo)).toBe(true);
  });

  it('keeps the rest of a week that has something wrong', async () => {
    const dish = { id: 'dish-1', recipeId: 'id-1', day: 0, meal: 'lunch', course: 'main' };
    const good = { ...dish, servings: 2, days: 1 };
    const weeks = [
      { weekStart: WEEK, dishes: [good, { ...good, day: 9 }], mealsOut: [{ day: 1, meal: 'x' }] },
      { weekStart: '2026-12-22' },
    ];
    const reading = await readJson(jsonOf({ weeks }));
    expect(reading).toMatchObject({
      ok: true,
      backup: {
        data: { weeks: [{ dishes: [good], mealsOut: [], extras: [] }] },
        problems: [
          { kind: 'week', name: WEEK },
          { kind: 'week', name: '' },
        ],
      },
    });
  });
});
