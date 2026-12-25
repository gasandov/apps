import { createMergeableStore } from 'tinybase';

import { setMockRecipes } from '@/dev/seed-mock-recipes';

import { addChatMessage } from '../chef-chat';
import { type AppStore, createAppStore } from '../create-store';
import { checkDeletions } from '../deletion-rule';
import { addExtraItem, clearTicked, removeExtraItem } from '../grocery';
import { contentHash, exportContent, mergeChanges, mergeContent } from '../mergeable-content';
import { applyStamped, type Cells, type StampedStore } from '../mergeable-stamps';
import { addDish, removeDish, setMealOut } from '../menus';
import { addRecipeMessage } from '../recipe-chat';
import { addRecipe, deleteRecipe, listRecipeIds, toggleFavorite, updateRecipe } from '../recipes';
import { addSampleRecipes } from '../sample-recipes';
import { expectSame, orphansIn, pastaInput, SAMPLE_IDS, testDeps } from './helpers';
import { SAVED_BEFORE_THE_RULE } from './saved-before-the-rule';

jest.mock('@/lib/uuid', () => ({ newId: () => jest.requireActual('crypto').randomUUID() }));

const WEEK = '2026-12-21';
const DAY = 24 * 3600 * 1000;
const START = 1_790_000_000_000;

/** One clock for all stores, so that whatever happens later has a newer time. */
let time = START;
const now = () => ++time;

beforeEach(() => {
  time = START;
});

const newStore = (getNow = now) => createAppStore(undefined, getNow);

async function finishDeletions(store: AppStore) {
  await mergeChanges(store, checkDeletions(store).changes);
}

async function mergeFrom(store: AppStore, other: AppStore) {
  await mergeContent(store, exportContent(other).text);
}

/** As after closing and opening the app, with the rule or, as before it existed, without. */
async function reopened(store: AppStore, { rule = true, getNow = now } = {}) {
  const copy = newStore(getNow);
  await mergeFrom(copy, store);
  if (rule) {
    await finishDeletions(copy);
  }
  return copy;
}

/** A row of each table, how it is deleted, and the cell that something else changes meanwhile. */
type Example = Readonly<{
  add: (store: AppStore, recipeId: string) => string;
  remove: (store: AppStore, rowId: string) => unknown;
  edit: (store: AppStore, rowId: string) => unknown;
}>;

const firstRow = (store: AppStore, tableId: 'recipeIngredients' | 'recipeSteps') =>
  store.getRowIds(tableId)[0] ?? '';

const EXAMPLES: Record<string, Example> = {
  recipes: {
    add: (_store, recipeId) => recipeId,
    remove: deleteRecipe,
    edit: (store, id) => store.setPartialRow('recipes', id, { title: 'Editada', updatedAt: 5 }),
  },
  recipeIngredients: {
    add: (store) => firstRow(store, 'recipeIngredients'),
    remove: (store, id) => store.delRow('recipeIngredients', id),
    edit: (store, id) => store.setCell('recipeIngredients', id, 'note', 'fresco'),
  },
  recipeSteps: {
    add: (store) => firstRow(store, 'recipeSteps'),
    remove: (store, id) => store.delRow('recipeSteps', id),
    edit: (store, id) => store.setCell('recipeSteps', id, 'text', 'Otro paso.'),
  },
  favorites: {
    add: (store, recipeId) => {
      toggleFavorite(store, recipeId, testDeps());
      return recipeId;
    },
    remove: (store, id) => toggleFavorite(store, id),
    edit: () => undefined, // It has a single cell. The unknown one below is what is left.
  },
  menus: {
    add: (store) => {
      setMealOut(store, WEEK, 1, 'lunch', true);
      return store.getRowIds('menus')[0] ?? '';
    },
    remove: (store, id) => store.delRow('menus', id),
    edit: (store, id) => store.setCell('menus', id, 'generatedBy', 'chef'),
  },
  menuItems: {
    add: (store, recipeId) => {
      const placement = { day: 0, meal: 'lunch', course: 'Sopa', servings: 4, days: 1 } as const;
      return addDish(store, { ...placement, weekStart: WEEK, recipeId });
    },
    remove: removeDish,
    edit: (store, id) => store.setCell('menuItems', id, 'servings', 9),
  },
  mealsOut: {
    add: (store) => {
      setMealOut(store, WEEK, 1, 'lunch', true);
      return store.getRowIds('mealsOut')[0] ?? '';
    },
    remove: (store) => setMealOut(store, WEEK, 1, 'lunch', false),
    edit: (store, id) => store.setCell('mealsOut', id, 'day', 2),
  },
  groceryItems: {
    add: (store) => addExtraItem(store, WEEK, { name: 'servilletas' }),
    remove: removeExtraItem,
    edit: (store, id) => store.setCell('groceryItems', id, 'checked', true),
  },
  chefMessages: {
    add: (store) => addChatMessage(store, { role: 'user', content: 'Hola' }),
    remove: (store, id) => store.delRow('chefMessages', id),
    edit: (store, id) => store.setCell('chefMessages', id, 'content', 'Adiós'),
  },
  recipeMessages: {
    add: (store, recipeId) => addRecipeMessage(store, recipeId, { role: 'user', content: 'Hola' }),
    remove: (store, id) => store.delRow('recipeMessages', id),
    edit: (store, id) => store.setCell('recipeMessages', id, 'content', 'Adiós'),
  },
};

/** The cells of a row, deleted ones and those this version doesn't know included. */
function stampedCells(store: StampedStore, tableId: string, rowId: string): Cells {
  const [tables] = store.getMergeableCellDiff({ [tableId]: { [rowId]: {} } });
  const cells = tables[tableId]?.[0][rowId]?.[0] ?? {};
  return Object.fromEntries(Object.entries(cells).flatMap(([id, c]) => (c ? [[id, c]] : [])));
}

const liveCells = (store: StampedStore, tableId: string, rowId: string) =>
  Object.entries(stampedCells(store, tableId, rowId))
    .filter(([, [thing]]) => thing !== undefined)
    .map(([cellId]) => cellId);

/** A cell that only a newer version of the app has, as it arrives from there. */
function addUnknownCell(store: AppStore, tableId: string, rowId: string) {
  const newer = createMergeableStore(undefined, now);
  newer.setCell(tableId, rowId, 'fromNewerVersion', 'x');
  applyStamped(store, { [tableId]: { [rowId]: stampedCells(newer, tableId, rowId) } });
}

describe.each(Object.entries(EXAMPLES))('a deleted row of %s', (tableId, example) => {
  /** The same row in two places; one deletes it and the other edits it. */
  async function conflict(first: 'deletion' | 'edit') {
    const one = newStore();
    const rowId = example.add(one, addRecipe(one, pastaInput(), testDeps()));
    const two = await reopened(one);
    const steps = [
      () => example.remove(one, rowId),
      () => {
        example.edit(two, rowId);
        addUnknownCell(two, tableId, rowId);
      },
    ];
    (first === 'deletion' ? steps : steps.reverse()).forEach((step) => step());
    return { one, two, rowId };
  }

  it.each(['deletion', 'edit'] as const)('stays deleted if the %s came first', async (first) => {
    const { one, two, rowId } = await conflict(first);
    await mergeFrom(two, one);
    await mergeFrom(one, two);
    expect(liveCells(two, tableId, rowId)).toContain('fromNewerVersion');
    await finishDeletions(one);
    await finishDeletions(two);
    expectSame(one, two); // Without exchanging anything else.
    expect(liveCells(one, tableId, rowId)).toEqual([]);
    expect(liveCells(await reopened(one), tableId, rowId)).toEqual([]);
    expect(checkDeletions(one).changes).toEqual({});
  });

  it('is finished by the check of what changed, which then finds nothing', async () => {
    const { one, two, rowId } = await conflict('deletion');
    const { checked } = checkDeletions(two);
    await mergeFrom(two, one);
    const second = checkDeletions(two, checked);
    expect(Object.keys(second.changes[tableId] ?? {})).toEqual([rowId]);
    await mergeChanges(two, second.changes);
    expect(checkDeletions(two, second.checked).changes).toEqual({});
  });
});

it('without the rule, an edited recipe comes back with no title', async () => {
  const one = newStore();
  const id = addRecipe(one, pastaInput(), testDeps());
  const two = await reopened(one);
  deleteRecipe(one, id);
  updateRecipe(two, id, pastaInput({ cuisine: 'Italiana' }), { ...testDeps(), now });
  await mergeFrom(one, two);
  expect((await reopened(one, { rule: false })).getCell('recipes', id, 'title')).toBe('');
  expect(listRecipeIds(await reopened(one))).toEqual([]);
});

describe('the rows of a recipe', () => {
  /** A recipe deleted in one place while the other one adds to it a row of each kind. */
  async function addWhileDeleted() {
    const one = newStore();
    const id = addRecipe(one, pastaInput(), testDeps());
    const kept = addRecipe(one, pastaInput(), { ...testDeps(), newId: () => `k-${now()}` });
    const two = await reopened(one);
    deleteRecipe(one, id);
    updateRecipe(two, id, pastaInput({ steps: ['1', '2', '3', '4'] }), {
      newId: () => `new-${now()}`,
      now,
    });
    for (const recipeId of [id, kept]) {
      EXAMPLES.favorites?.add(two, recipeId);
      EXAMPLES.menuItems?.add(two, recipeId);
      EXAMPLES.recipeMessages?.add(two, recipeId);
    }
    return { one, two, id, kept };
  }

  it('go with it when it is known to be deleted, and others stay', async () => {
    const { one, two, kept } = await addWhileDeleted();
    const { checked } = checkDeletions(two); // Its rows don't change after this.
    await mergeFrom(two, one);
    expect(orphansIn(two)).not.toEqual([]);
    await mergeChanges(two, checkDeletions(two, checked).changes);
    expect(orphansIn(two)).toEqual([]);
    expect(listRecipeIds(two)).toEqual([kept]);
    for (const tableId of ['favorites', 'menuItems', 'recipeMessages'] as const) {
      expect(two.getRowCount(tableId)).toBe(1);
    }
  });

  it('go too if they arrive after the deletion was checked', async () => {
    const { one, two, kept } = await addWhileDeleted();
    const { checked } = checkDeletions(one);
    await mergeFrom(one, two);
    await mergeChanges(one, checkDeletions(one, checked).changes);
    expect(orphansIn(one)).toEqual([]);
    expect(listRecipeIds(one)).toEqual([kept]);
  });

  it('are left alone when it is only missing', async () => {
    const { two, id } = await addWhileDeleted();
    const [[{ recipes, ...tables }]] = two.getMergeableContent();
    const alone = newStore();
    await mergeContent(alone, JSON.stringify([[tables], [{}]]), false);
    expect(recipes).toBeDefined();
    expect(orphansIn(alone)).toContain(id);
    expect(checkDeletions(alone).changes).toEqual({});
  });
});

describe('a row added again with the id of a deleted one', () => {
  it('stays, here and where only the deletion was known', async () => {
    const store = newStore();
    const add = () => {
      const id = addRecipe(store, pastaInput(), testDeps()); // The same ids each time.
      toggleFavorite(store, id, testDeps());
      setMealOut(store, WEEK, 1, 'lunch', true);
      return id;
    };
    const id = add();
    const stale = await reopened(store);
    deleteRecipe(store, id);
    setMealOut(store, WEEK, 1, 'lunch', false);
    const other = await reopened(store);
    const { checked } = checkDeletions(other);
    add();
    stale.setCell('recipes', id, 'title', 'Editada'); // Newer than all of it.
    const seen = store.getTables();
    expect(checkDeletions(store).changes).toEqual({});
    await mergeFrom(other, store);
    expect(checkDeletions(other, checked).changes).toEqual({});
    expect(other.getTables()).toEqual(seen);
    await mergeFrom(other, stale);
    expect(checkDeletions(other).changes).toEqual({});
    expect(other.getCell('recipes', id, 'title')).toBe('Editada');
  });

  it('includes development mocks', async () => {
    const store = newStore();
    for (const size of [100, 0, 100]) {
      setMockRecipes(store, size, time);
      expect(checkDeletions(store).changes).toEqual({});
      expect(listRecipeIds(await reopened(store))).toHaveLength(size);
    }
  });
});

describe('what was saved before the rule existed', () => {
  it('loses nothing', async () => {
    const store = newStore();
    await mergeContent(store, SAVED_BEFORE_THE_RULE);
    const hash = contentHash(store);
    expect(listRecipeIds(store)).toHaveLength(4);
    expect(checkDeletions(store).changes).toEqual({});
    await finishDeletions(store);
    expect(contentHash(store)).toBe(hash);
  });

  it.each([
    ['recipes', 'createdAt'],
    ['recipeIngredients', 'recipeId'],
    ['recipeSteps', 'recipeId'],
    ['favorites', 'createdAt'],
    ['menus', 'weekStart'],
    ['menuItems', 'menuId'],
    ['mealsOut', 'menuId'],
    ['groceryItems', 'menuId'],
    ['chefMessages', 'createdAt'],
    ['recipeMessages', 'recipeId'],
  ])('loses nothing if a row of %s has no %s, or one with no time', async (tableId, marker) => {
    // The last one is how TinyBase writes that a value was deleted.
    for (const stamp of [undefined, ['', ''], ['\uFFFC', '']]) {
      const [[tables]] = JSON.parse(SAVED_BEFORE_THE_RULE);
      const rows: Record<string, [Record<string, unknown>]> = tables[tableId][0];
      const living = Object.values(rows).filter(([cells]) =>
        Object.values(cells).some((cell) => Array.isArray(cell) && cell[0] !== '\uFFFC'),
      );
      expect(living).not.toEqual([]);
      living.forEach(([cells]) => (cells[marker] = stamp));
      const store = newStore();
      await mergeContent(store, JSON.stringify([[tables], [{}]]), false);
      expect(checkDeletions(store).changes).toEqual({});
    }
  });
});

describe('wrong clocks', () => {
  /** A recipe that one device edits and another deletes, each with its own clock. */
  async function conflict(editClock: number, deletionClock: number) {
    const one = newStore(() => now() - 2 * DAY);
    const id = addRecipe(one, pastaInput(), testDeps());
    const editor = await reopened(one, { getNow: () => now() + editClock });
    const deleter = await reopened(one, { getNow: () => now() + deletionClock });
    updateRecipe(editor, id, pastaInput({ title: 'Editada' }), testDeps());
    deleteRecipe(deleter, id);
    return { editor, deleter };
  }

  it.each([
    ['edit is a day ahead', DAY, 0],
    ['edit is a day behind', -DAY, 0],
    ['deletion is a day ahead', 0, DAY],
    ['deletion is a day behind', 0, -DAY],
    ['both are a year ahead', 365 * DAY, 365 * DAY],
  ])('do not matter when the %s', async (_name, editClock, deletionClock) => {
    const { editor, deleter } = await conflict(editClock, deletionClock);
    const onTime = newStore();
    await mergeFrom(onTime, editor);
    await mergeFrom(onTime, deleter);
    await finishDeletions(onTime);
    await mergeFrom(editor, deleter);
    await finishDeletions(editor);
    for (const store of [onTime, editor]) {
      expect(store.getTables()).toEqual({});
      const again = await reopened(store, { getNow: () => START - 365 * DAY });
      expect(again.getTables()).toEqual({});
      expect(checkDeletions(again).changes).toEqual({});
    }
    expect(contentHash(onTime)).toBe(contentHash(editor));
  });

  it('leave nothing half deleted when TinyBase refuses a deletion', async () => {
    const ahead = newStore(() => now() + DAY);
    const id = addRecipe(ahead, pastaInput(), testDeps());
    const store = await reopened(ahead);
    expect(() => deleteRecipe(store, id)).toThrow('tinybase:13');
    expect(checkDeletions(store).changes).toEqual({});
    expect(store.getTables()).toEqual(ahead.getTables());
  });
});

describe('putting groceries away', () => {
  it('leaves nothing of an item deleted elsewhere before it was put away', async () => {
    const here = newStore();
    const id = addExtraItem(here, WEEK, { name: 'velas' });
    here.setCell('groceryItems', id, 'checked', true);
    const there = await reopened(here);
    removeExtraItem(there, id);
    expect(clearTicked(here, WEEK)).toBe(1);

    await mergeFrom(here, there);
    await finishDeletions(here);
    await mergeFrom(there, here);
    await finishDeletions(there);

    expectSame(here, there);
    expect(here.getRowIds('groceryItems')).toEqual([]);
    expect(there.getRowIds('groceryItems')).toEqual([]);
  });
});

describe('samples, which can come back', () => {
  const SAMPLE = SAMPLE_IDS[0];
  /** Deletes only the title, later than the marker's time, as two devices together can do. */
  function deleteTitle(store: AppStore, id: string) {
    const deletion = createAppStore(undefined, now);
    addSampleRecipes(deletion);
    deletion.setRow('recipes', id, { title: 'x' });
    deletion.delRow('recipes', id);
    const title = deletion.getMergeableContent()[0][0].recipes?.[0][id]?.[0].title;
    applyStamped(store, { recipes: { [id]: { title: [undefined, title?.[1]] } } });
  }

  it('are deleted if any cell was deleted after the marker', async () => {
    const store = newStore();
    addSampleRecipes(store);
    deleteTitle(store, SAMPLE);
    await finishDeletions(store);
    expect(listRecipeIds(store)).not.toContain(SAMPLE);
    expect(orphansIn(store)).toEqual([]);
  });

  it('stay whatever is edited in them, now and after reopening', async () => {
    const store = newStore();
    addSampleRecipes(store);
    toggleFavorite(store, SAMPLE, testDeps());
    toggleFavorite(store, SAMPLE, testDeps());
    toggleFavorite(store, SAMPLE, testDeps());
    const input = pastaInput({ photoUri: 'photo:1', steps: [], notes: '' });
    updateRecipe(store, SAMPLE, input, testDeps());
    updateRecipe(store, SAMPLE, { ...input, photoUri: '', ingredients: [] }, testDeps());
    expect(checkDeletions(store).changes).toEqual({});
    const copy = await reopened(store);
    expect(copy.getTables()).toEqual(store.getTables());
    expect(checkDeletions(copy).changes).toEqual({});
  });

  it('are the only ones: the marker decides for a recipe of the person', () => {
    const store = newStore();
    const id = addRecipe(store, pastaInput(), testDeps());
    deleteTitle(store, id);
    expect(checkDeletions(store).changes).toEqual({});
  });
});
