import { createStore } from 'tinybase';

import { addChatMessage, clearChat } from '../chef-chat';
import { type AppStore, createAppStore } from '../create-store';
import { checkDeletions } from '../deletion-rule';
import {
  addExtraItem,
  clearTicked,
  groceryListFromTables,
  removeExtraItem,
  setItemChecked,
} from '../grocery';
import { contentHash, exportContent, mergeContent } from '../mergeable-content';
import { addDish } from '../menus';
import {
  addRecipe,
  deleteRecipe,
  getRecipe,
  isFavorite,
  toggleFavorite,
  updateRecipe,
} from '../recipes';
import { createRelay } from '../relay';
import { copyFromRelay, copyToRelay } from '../relay-copy';
import { orphansIn, pastaInput, randomFrom, testDeps } from './helpers';

/** Edits of what was saved while the device's clock was ahead, once the clock is right again. */

const WEEK = '2026-12-21';
const DAY = 24 * 3600 * 1000;
const START = 1_790_000_000_000;

let time = START;
let deps = testDeps();
const now = () => ++time;

beforeEach(() => {
  time = START;
  deps = testDeps();
});

const newStore = (getNow = now) => createAppStore(undefined, getNow);

/** As after closing and opening the app. */
async function reopened(store: AppStore, getNow = now): Promise<AppStore> {
  const copy = newStore(getNow);
  await mergeContent(copy, exportContent(store).text);
  return copy;
}

/** Opens what `fill` saved while the clock was a day ahead; now the clock is right. */
async function savedAhead(fill: (store: AppStore) => void): Promise<AppStore> {
  const ahead = newStore(() => now() + DAY);
  fill(ahead);
  return reopened(ahead);
}

/** What `store` shows is also what it shows after reopening, and wins over `older`. */
async function expectToStay(store: AppStore, older: AppStore) {
  const seen = store.getContent();
  const again = await reopened(store);
  expect(again.getContent()).toEqual(seen);
  await mergeContent(again, exportContent(older).text);
  const other = await reopened(older);
  await mergeContent(other, exportContent(store).text);
  for (const merged of [again, other]) {
    expect(merged.getContent()).toEqual(seen);
    expect(contentHash(merged)).toBe(contentHash(store));
    expect(checkDeletions(merged).changes).toEqual({});
  }
}

const dishOf = (recipeId: string) =>
  ({
    weekStart: WEEK,
    recipeId,
    day: 0,
    meal: 'lunch',
    course: 'Sopa',
    servings: 4,
    days: 1,
  }) as const;
const groceriesOf = (store: AppStore) =>
  groceryListFromTables(WEEK, {
    menuItems: store.getTable('menuItems'),
    recipes: store.getTable('recipes'),
    recipeIngredients: store.getTable('recipeIngredients'),
    ingredients: store.getTable('ingredients'),
    groceryItems: store.getTable('groceryItems'),
    mealsOut: store.getTable('mealsOut'),
  });

describe('something saved with the clock ahead', () => {
  it('can be ticked, unticked and put away in the grocery list', async () => {
    const saved = await savedAhead((store) => {
      const id = addRecipe(store, pastaInput(), deps);
      addDish(store, dishOf(id), deps);
      addExtraItem(store, WEEK, { name: 'velas' }, deps);
      groceriesOf(store).forEach((item) => setItemChecked(store, WEEK, item, true));
    });
    const store = await reopened(saved);
    for (const checked of [false, true, false, true]) {
      groceriesOf(store).forEach((item) => setItemChecked(store, WEEK, item, checked));
      expect(groceriesOf(store).map((item) => item.checked)).toEqual([checked, checked, checked]);
      await expectToStay(store, saved);
    }
    expect(clearTicked(store, WEEK)).toBe(3);
    expect(groceriesOf(store).every((item) => item.cleared)).toBe(true);
    await expectToStay(store, saved);
  });

  it('can be edited: a whole recipe, with fewer and with more lines', async () => {
    let id = '';
    const saved = await savedAhead((store) => (id = addRecipe(store, pastaInput(), deps)));
    const store = await reopened(saved);
    const [first] = pastaInput().ingredients;
    const shorter = { title: 'Corta', ingredients: first ? [first] : [], steps: ['Todo junto.'] };
    const longer = { title: 'Larga', notes: 'Nota', steps: ['Uno.', 'Dos.', 'Tres.'] };
    for (const edit of [shorter, longer]) {
      expect(updateRecipe(store, id, pastaInput(edit), deps)).toBe(true);
      expect(getRecipe(store, id)).toMatchObject(pastaInput(edit));
      await expectToStay(store, saved);
    }
  });

  it('can be deleted: a whole recipe with all that points to it', async () => {
    let id = '';
    const saved = await savedAhead((store) => {
      id = addRecipe(store, pastaInput(), deps);
      toggleFavorite(store, id, deps);
      addDish(store, dishOf(id), deps);
    });
    const store = await reopened(saved);
    expect(deleteRecipe(store, id)).toBe(true);
    expect(store.getRowIds('recipes')).toEqual([]);
    expect(orphansIn(store)).toEqual([]);
    await expectToStay(store, saved);
  });

  it('can come back after being deleted with the clock ahead', async () => {
    let id = '';
    const saved = await savedAhead((store) => {
      id = addRecipe(store, pastaInput(), deps);
      toggleFavorite(store, id, deps);
      toggleFavorite(store, id, deps);
      store.setRow('groceryItems', 'tick', { menuId: 'm', ingredientName: 'sal', checked: true });
      store.delRow('groceryItems', 'tick');
    });
    const store = await reopened(saved);
    expect(toggleFavorite(store, id, deps)).toBe(true);
    // Only some cells are given: the others come back with their defaults, also after reopening.
    store.setRow('groceryItems', 'tick', { menuId: 'm', ingredientName: 'pan' });
    expect(isFavorite(store, id)).toBe(true);
    expect(store.getRow('groceryItems', 'tick')).toMatchObject({
      ingredientName: 'pan',
      checked: false,
      unit: null,
    });
    await expectToStay(store, saved);
  });

  it('can be changed if it is a setting, or a whole table', async () => {
    const saved = await savedAhead((store) => {
      store.setValue('colorScheme', 'dark');
      addChatMessage(store, { role: 'user', content: 'Hola' }, deps);
    });
    const store = await reopened(saved);
    store.setValue('colorScheme', 'light');
    clearChat(store);
    expect(store.getValue('colorScheme')).toBe('light');
    expect(store.getTable('chefMessages')).toEqual({});
    await expectToStay(store, saved);
  });
});

it('gives the future only to what had it, so that everything else still syncs now', async () => {
  let id = '';
  const saved = await savedAhead((store) => (id = addRecipe(store, pastaInput(), deps)));
  const onTime = addRecipe(saved, pastaInput({ title: 'A tiempo' }), deps);
  updateRecipe(saved, id, pastaInput({ title: 'Editada' }), deps);
  const later = addRecipe(saved, pastaInput({ title: 'Después' }), deps);
  updateRecipe(saved, onTime, pastaInput({ title: 'También a tiempo' }), deps);

  const [relay, other] = [createRelay(), newStore()];
  const { heldUntil } = copyToRelay(saved, relay, time);
  expect(heldUntil).toBeGreaterThan(time + DAY / 2);
  copyFromRelay(relay, other, time);
  expect(getRecipe(other, onTime)?.title).toBe('También a tiempo');
  expect(getRecipe(other, later)?.title).toBe('Después');
  expect(getRecipe(other, id)).toBeUndefined();

  time += 2 * DAY;
  expect(copyToRelay(saved, relay, time).heldUntil).toBeUndefined();
  copyFromRelay(relay, other, time);
  expect(getRecipe(other, id)?.title).toBe('Editada');
});

it('works again and again, and however far ahead the clock was', async () => {
  let id = '';
  const ahead = newStore(() => now() + 3650 * DAY);
  id = addRecipe(ahead, pastaInput(), deps);
  let store = await reopened(ahead);
  for (let count = 0; count < 20; count++) {
    store.setCell('recipes', id, 'title', `Título ${count}`);
    store.setCell('recipes', id, 'title', (title) => `${title}!`);
    expect(getRecipe(store, id)?.title).toBe(`Título ${count}!`);
    if (count % 5 === 0) {
      store = await reopened(store);
    }
  }
  await expectToStay(store, ahead);
});

describe('a write after another one over the future', () => {
  const HOUR = DAY / 24;

  it('does not bring back an item that was removed once its time had passed', async () => {
    let id = '';
    const store = await savedAhead((ahead) => {
      id = addExtraItem(ahead, WEEK, { name: 'velas' }, deps);
      time += 4 * HOUR;
      ahead.setValue('colorScheme', 'dark');
    });
    store.setPartialRow('groceryItems', id, { checked: true });
    time = START + DAY + HOUR; // The time of the item has passed, that of the theme hasn't.
    expect(removeExtraItem(store, id)).toBe(true);
    store.setValue('colorScheme', 'light');
    expect(store.getValue('colorScheme')).toBe('light');
    expect(store.getTable('groceryItems')).toEqual({});
  });

  /** Two tabs; the first one has just edited a recipe with only its title from the future. */
  async function twoTabs() {
    const one = await savedAhead((ahead) => ahead.setValue('colorScheme', 'dark'));
    const id = addRecipe(one, pastaInput({ notes: 'Vieja' }), deps);
    const ahead = await reopened(one, () => now() + DAY);
    ahead.setCell('recipes', id, 'title', 'Del futuro');
    await mergeContent(one, exportContent(ahead).text);
    one.setCell('recipes', id, 'title', 'Editada');
    return { one, two: await reopened(one), id };
  }

  it('does not undo what another tab edited meanwhile', async () => {
    const { one, two, id } = await twoTabs();
    two.setCell('recipes', id, 'notes', 'Nueva');
    await mergeContent(one, exportContent(two).text);
    one.setValue('colorScheme', 'light');
    expect(getRecipe(one, id)).toMatchObject({ title: 'Editada', notes: 'Nueva' });
  });

  it('does not bring back a recipe that another tab deleted meanwhile', async () => {
    const { one, two, id } = await twoTabs();
    deleteRecipe(two, id);
    await mergeContent(one, exportContent(two).text);
    one.setValue('colorScheme', 'light');
    expect(one.getTables()).toEqual({});
  });

  it('does not mix the row of another edit into one that comes back', async () => {
    const store = await savedAhead((ahead) => {
      for (const id of ['a', 'b']) {
        ahead.setRow('groceryItems', id, { menuId: 'm', ingredientName: id });
      }
      ahead.delRow('groceryItems', 'b');
    });
    store.setCell('groceryItems', 'a', 'checked', true);
    const other = await reopened(store);
    other.delRow('groceryItems', 'a');
    await mergeContent(store, exportContent(other).text);
    store.setRow('groceryItems', 'b', { menuId: 'm', ingredientName: 'leche' });
    expect(store.getRowIds('groceryItems')).toEqual(['b']);
  });
});

/** The writes of the app, on a store with any schema or none. */
interface Writer {
  hasRow(tableId: string, rowId: string): boolean;
  setCell(tableId: string, rowId: string, cellId: string, cell: string | boolean): unknown;
  setRow(tableId: string, rowId: string, row: object): unknown;
  delRow(tableId: string, rowId: string): unknown;
  delTable(tableId: string): unknown;
  setValue(valueId: string, value: string | boolean): unknown;
}

function randomWrite(random: (below: number) => number): (store: Writer) => unknown {
  const [text, id, isOn] = [`t${random(50)}`, `row${random(4)}`, random(2) === 0];
  const item = {
    menuId: 'm',
    ingredientName: text,
    totalQuantity: null,
    unit: null,
    checked: false,
    extra: true,
    cleared: false,
  };
  const tick = (store: Writer) =>
    store.hasRow('groceryItems', id) && store.setCell('groceryItems', id, 'checked', isOn);
  const writes = [
    tick,
    tick,
    tick,
    (store: Writer) => store.setRow('groceryItems', id, item),
    (store: Writer) => store.setRow('groceryItems', id, item),
    (store: Writer) => store.delRow('groceryItems', id),
    (store: Writer) => store.setRow('recipeSteps', id, { recipeId: 'r', position: 1, text }),
    (store: Writer) => store.delRow('recipeSteps', id),
    (store: Writer) => store.setValue('colorScheme', text),
    (store: Writer) => store.setValue('showDinner', isOn),
  ];
  return random(25) === 0
    ? (store) => store.delTable('recipeSteps')
    : (writes[random(writes.length)] ?? tick);
}

// The plain store has no times: what shows in it is always whatever was done last.
it.each(Array.from({ length: 30 }, (_seed, index) => index + 1))(
  'does the same as a plain store, with two tabs and passing time (seed %i)',
  async (seed) => {
    const HOUR = DAY / 24;
    const random = randomFrom(seed);
    const first = await savedAhead((ahead) => {
      for (let count = 0; count < 15; count++) {
        time += random(2 * HOUR);
        randomWrite(random)(ahead);
      }
      time = START;
    });
    const [tablesSchema, valuesSchema] = JSON.parse(first.getSchemaJson());
    const plain = createStore().setSchema(tablesSchema, valuesSchema);
    plain.setContent(first.getContent());
    const tabs = [first, await reopened(first)];
    let last = first;
    for (let count = 0; count < 60; count++) {
      const tab = tabs[random(2)] ?? first;
      if (tab !== last) {
        await mergeContent(tab, exportContent(last).text);
        last = tab;
      }
      time += random(3) === 0 ? random(4 * HOUR) : random(5);
      const write = randomWrite(random);
      write(tab);
      write(plain);
      expect(tab.getContent()).toEqual(plain.getContent());
    }
    expect((await reopened(last)).getContent()).toEqual(plain.getContent());
  },
);
