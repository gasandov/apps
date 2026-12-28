import { createAppStore, type AppStore } from '../create-store';
import {
  addExtraItem,
  clearTicked,
  groceryItemId,
  groceryListFromTables,
  removeExtraItem,
  setItemChecked,
} from '../grocery';
import { addDish, menuIdForWeek, removeDish, setMealOut, updateDish } from '../menus';
import { moveToRecentlyDeleted, recoverRecipe } from '../recently-deleted';
import { addRecipe, deleteRecipe, updateRecipe } from '../recipes';
import { expectSame, pastaInput, testDeps } from './helpers';

const WEEK = '2026-12-21';
const NEXT_WEEK = '2026-12-28';

function setup() {
  const store = createAppStore();
  const deps = testDeps();
  const pastaId = addRecipe(store, pastaInput(), deps);
  const salsaId = addRecipe(
    store,
    pastaInput({
      title: 'Salsa roja',
      baseServings: 2,
      ingredients: [
        { quantity: 250, unit: 'g', ingredientName: 'jitomates', note: '', scalable: true },
        { quantity: null, unit: null, ingredientName: 'Sal', note: 'al gusto', scalable: false },
      ],
    }),
    deps,
  );
  const dish = {
    weekStart: WEEK,
    day: 0,
    meal: 'lunch' as const,
    course: 'main',
    servings: 4,
    days: 1,
  };
  return { store, deps, pastaId, salsaId, dish };
}

function list(store: AppStore, weekStart = WEEK) {
  return groceryListFromTables(weekStart, {
    menuItems: store.getTable('menuItems'),
    recipes: store.getTable('recipes'),
    recipeIngredients: store.getTable('recipeIngredients'),
    ingredients: store.getTable('ingredients'),
    groceryItems: store.getTable('groceryItems'),
    mealsOut: store.getTable('mealsOut'),
  });
}

function item(store: AppStore, name: string, weekStart = WEEK) {
  const found = list(store, weekStart).find((entry) => entry.name === name);
  if (found === undefined) {
    throw new Error(`No grocery item named ${name}`);
  }
  return found;
}

function summary(store: AppStore, weekStart = WEEK) {
  return list(store, weekStart).map(({ name, quantity, unit, checked }) =>
    `${checked ? '✓ ' : ''}${name} ${quantity ?? '-'} ${unit ?? ''}`.trim(),
  );
}

describe('groceryListFromTables', () => {
  it('buys enough for every day a dish is eaten, counting it once', () => {
    const { store, deps, pastaId, dish } = setup();
    // 500 g of pasta makes 4 servings: 4 servings a day over 3 days is 1.5 kg.
    addDish(store, { ...dish, recipeId: pastaId, servings: 4, days: 3 }, deps);
    expect(item(store, 'pasta')).toMatchObject({ quantity: 1.5, unit: 'kg' });
  });

  it('skips the days of a dish that are marked «Comemos fuera», even after a sync collision', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId, servings: 4, days: 3 }, deps);
    // Another device marks the second day out after this dish was planned.
    setMealOut(store, WEEK, 1, 'lunch', true);
    expect(item(store, 'pasta')).toMatchObject({ quantity: 1, unit: 'kg' });
    // Marking dinner doesn't touch lunch.
    setMealOut(store, WEEK, 2, 'dinner', true);
    expect(item(store, 'pasta')).toMatchObject({ quantity: 1, unit: 'kg' });
  });

  it('is empty when the week has no menu', () => {
    const { store } = setup();
    expect(list(store)).toEqual([]);
  });

  it("builds the list from the week's dishes, scaled and added up", () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId, servings: 8 }, deps);
    addDish(store, { ...dish, recipeId: salsaId, day: 1, servings: 4 }, deps);
    addDish(store, { ...dish, recipeId: pastaId, weekStart: NEXT_WEEK }, deps);

    expect(list(store)).toEqual([
      {
        id: groceryItemId(WEEK, 'jitomate|mass'),
        name: 'jitomates',
        quantity: 500,
        unit: 'g',
        section: 'produce',
        checked: false,
        extra: false,
        cleared: false,
      },
      expect.objectContaining({ name: 'pasta', quantity: 1, unit: 'kg', section: 'pantry' }),
      expect.objectContaining({ name: 'sal', quantity: null, unit: null, section: 'spices' }),
    ]);
    expect(summary(store, NEXT_WEEK)).toEqual(['pasta 500 g', 'sal -']);
  });

  it('follows menu and recipe changes', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    const pasta = addDish(store, { ...dish, recipeId: pastaId }, deps);
    const salsa = addDish(store, { ...dish, recipeId: salsaId }, deps);

    updateDish(store, pasta, { day: 0, meal: 'lunch', course: 'main', servings: 2, days: 1 });
    expect(summary(store)).toContain('pasta 250 g');

    removeDish(store, salsa);
    expect(summary(store)).toEqual(['pasta 250 g', 'sal -']);

    updateRecipe(store, pastaId, pastaInput({ title: 'Pasta', ingredients: [] }), deps);
    expect(summary(store)).toEqual([]);

    addDish(store, { ...dish, recipeId: salsaId }, deps);
    deleteRecipe(store, salsaId);
    expect(summary(store)).toEqual([]);
  });

  it('uses a section the user chose for an ingredient, singular or plural', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    store.setRow('ingredients', 'i1', { name: 'Pasta', storeSection: 'other' });
    store.setRow('ingredients', 'i2', { name: 'sal', storeSection: 'not-a-section' });
    store.setRow('ingredients', 'i3', { name: 'Jitomate', storeSection: 'pantry' });
    addDish(store, { ...dish, recipeId: salsaId }, deps);
    expect(item(store, 'jitomates').section).toBe('pantry');
    expect(item(store, 'pasta').section).toBe('other');
    expect(item(store, 'sal').section).toBe('spices');
  });
});

describe('ticking items', () => {
  it('keeps ticks when the menu changes and the total does not grow', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    const pasta = addDish(store, { ...dish, recipeId: pastaId, servings: 8 }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    setItemChecked(store, WEEK, item(store, 'sal'), true);

    addDish(store, { ...dish, recipeId: salsaId }, deps);
    updateDish(store, pasta, { day: 3, meal: 'dinner', course: 'main', servings: 6, days: 1 });
    expect(summary(store)).toEqual(['jitomates 500 g', '✓ pasta 750 g', '✓ sal -']);
  });

  it('unticks an item when the menu now needs more of it', () => {
    const { store, deps, pastaId, dish } = setup();
    const pasta = addDish(store, { ...dish, recipeId: pastaId }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);

    addDish(store, { ...dish, recipeId: pastaId, day: 4, servings: 2 }, deps);
    expect(item(store, 'pasta')).toMatchObject({ quantity: 750, checked: false });

    // Ticking again saves the new total; going back down keeps the tick.
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    removeDish(store, pasta);
    expect(item(store, 'pasta')).toMatchObject({ quantity: 250, checked: true });
  });

  it('unticks an item', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    setItemChecked(store, WEEK, item(store, 'pasta'), false);
    expect(item(store, 'pasta').checked).toBe(false);
  });

  it('keeps ticks of each week apart', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    addDish(store, { ...dish, recipeId: pastaId, weekStart: NEXT_WEEK }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    expect(item(store, 'pasta', NEXT_WEEK).checked).toBe(false);
  });
});

describe('ticks saved before amounts with no unit counted as pieces', () => {
  function setupEggs() {
    const base = setup();
    const eggs = (quantity: number, unit: 'piece' | null) =>
      ({ quantity, unit, ingredientName: 'huevos', note: '', scalable: true }) as const;
    const recipeId = addRecipe(
      base.store,
      pastaInput({ title: 'Huevos', ingredients: [eggs(2, null)] }),
      base.deps,
    );
    addDish(base.store, { ...base.dish, recipeId }, base.deps);
    /** A tick as the previous version stored it, under the `count` key. */
    const oldTick = (totalQuantity: number) =>
      base.store.setRow('groceryItems', groceryItemId(WEEK, 'huevo|count'), {
        menuId: menuIdForWeek(WEEK),
        ingredientName: 'huevos',
        totalQuantity,
        unit: null,
        checked: true,
        extra: false,
        cleared: false,
      });
    return { ...base, oldTick };
  }

  it('stay ticked, also after «Limpiar marcados»', () => {
    const { store, oldTick } = setupEggs();
    oldTick(2);
    expect(item(store, 'huevos').checked).toBe(true);
    clearTicked(store, WEEK);
    expect(item(store, 'huevos')).toMatchObject({ checked: true, cleared: true });
  });

  it('can be unticked', () => {
    const { store, oldTick } = setupEggs();
    oldTick(2);
    setItemChecked(store, WEEK, item(store, 'huevos'), false);
    expect(item(store, 'huevos').checked).toBe(false);
  });

  it('add to a tick of pieces of the same ingredient', () => {
    const { store, oldTick } = setupEggs();
    store.setRow('groceryItems', groceryItemId(WEEK, 'huevo|piece'), {
      menuId: menuIdForWeek(WEEK),
      ingredientName: 'huevos',
      totalQuantity: 1,
      unit: 'piece',
      checked: true,
      extra: false,
      cleared: false,
    });
    oldTick(1);
    expect(item(store, 'huevos')).toMatchObject({ quantity: 2, checked: true });
  });
});

describe('extra items', () => {
  it('adds, ticks and removes items by hand, kept through menu changes', () => {
    const { store, deps, pastaId, dish } = setup();
    const extraId = addExtraItem(store, WEEK, { name: '  Servilletas ' }, deps);
    addExtraItem(store, WEEK, { name: 'queso', quantity: 200, unit: 'g' }, deps);
    const pasta = addDish(store, { ...dish, recipeId: pastaId }, deps);

    // Extras sit after the menu's lines of their section.
    expect(summary(store)).toEqual(['queso 200 g', 'pasta 500 g', 'sal -', 'Servilletas -']);

    setItemChecked(store, WEEK, item(store, 'Servilletas'), true);
    removeDish(store, pasta);
    expect(summary(store)).toEqual(['queso 200 g', '✓ Servilletas -']);
    expect(summary(store, NEXT_WEEK)).toEqual([]);

    expect(removeExtraItem(store, extraId)).toBe(true);
    expect(removeExtraItem(store, extraId)).toBe(false);
    expect(summary(store)).toEqual(['queso 200 g']);
  });

  it('does not remove lines built from the menu', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    const pasta = item(store, 'pasta');
    setItemChecked(store, WEEK, pasta, true);
    expect(removeExtraItem(store, pasta.id)).toBe(false);
  });

  it('refuses a blank name or a bad quantity, and drops the unit without a quantity', () => {
    const { store, deps } = setup();
    expect(() => addExtraItem(store, WEEK, { name: ' ' }, deps)).toThrow('name');
    expect(() => addExtraItem(store, WEEK, { name: 'pan', quantity: 0 }, deps)).toThrow('quantity');
    const id = addExtraItem(store, WEEK, { name: 'pan', unit: 'piece' }, deps);
    expect(store.getCell('groceryItems', id, 'unit')).toBeNull();
  });
});

describe('clearTicked', () => {
  function shown(store: AppStore, weekStart = WEEK) {
    return list(store, weekStart)
      .filter((entry) => !entry.cleared)
      .map(({ name, checked }) => `${checked ? '✓ ' : ''}${name}`);
  }

  it('leaves alone the ticks of a recently deleted recipe, which come back with it', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    addExtraItem(store, WEEK, { name: 'café' }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    setItemChecked(store, WEEK, item(store, 'café'), true);
    moveToRecentlyDeleted(store, pastaId);
    expect(clearTicked(store, WEEK)).toBe(1);
    recoverRecipe(store, pastaId);
    expect(shown(store)).toContain('✓ pasta');
    expect(shown(store)).not.toContain('✓ café');
  });

  it('puts away ticked menu lines and extras, and leaves the unticked ones', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    addDish(store, { ...dish, recipeId: salsaId }, deps);
    addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
    addExtraItem(store, WEEK, { name: 'café' }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    setItemChecked(store, WEEK, item(store, 'servilletas'), true);

    expect(clearTicked(store, WEEK)).toBe(2);
    expect(shown(store)).toEqual(['jitomates', 'sal', 'café']);
    // Still bought, just put away.
    expect(item(store, 'pasta')).toMatchObject({ checked: true, cleared: true });
    expect(item(store, 'servilletas')).toMatchObject({ checked: true, cleared: true });
  });

  it('writes only the put-away mark of ticked rows, and nothing the second time', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    const salsa = addDish(store, { ...dish, recipeId: salsaId }, deps);
    const extraId = addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
    addExtraItem(store, WEEK, { name: 'café' }, deps);
    addDish(store, { ...dish, recipeId: pastaId, weekStart: NEXT_WEEK }, deps);
    const nextExtraId = addExtraItem(store, NEXT_WEEK, { name: 'velas' }, deps);
    setItemChecked(store, NEXT_WEEK, item(store, 'pasta', NEXT_WEEK), true);
    setItemChecked(store, NEXT_WEEK, item(store, 'velas', NEXT_WEEK), true);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    setItemChecked(store, WEEK, item(store, 'servilletas'), true);
    setItemChecked(store, WEEK, item(store, 'sal'), true);
    setItemChecked(store, WEEK, item(store, 'sal'), false);
    // Ticked, but no longer on the menu: it stays as it is.
    setItemChecked(store, WEEK, item(store, 'jitomates'), true);
    removeDish(store, salsa);

    const written: string[] = [];
    store.addCellListener(null, null, null, (_store, tableId, rowId, cellId) => {
      written.push(`${tableId} ${rowId} ${cellId}`);
    });
    expect(clearTicked(store, WEEK)).toBe(2);
    expect(written.sort()).toEqual(
      [
        `groceryItems ${groceryItemId(WEEK, 'pasta|mass')} cleared`,
        `groceryItems ${extraId} cleared`,
      ].sort(),
    );
    expect(store.getCell('groceryItems', nextExtraId, 'cleared')).toBe(false);

    written.length = 0;
    expect(clearTicked(store, WEEK)).toBe(0);
    expect(written).toEqual([]);

    // The salsa comes back: its tick is still there.
    addDish(store, { ...dish, recipeId: salsaId }, deps);
    expect(item(store, 'jitomates')).toMatchObject({ checked: true, cleared: false });
  });

  it('an extra put away can be brought back, ticked again or deleted for good', () => {
    const { store, deps } = setup();
    const id = addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
    setItemChecked(store, WEEK, item(store, 'servilletas'), true);
    clearTicked(store, WEEK);

    setItemChecked(store, WEEK, item(store, 'servilletas'), false);
    expect(shown(store)).toEqual(['servilletas']);
    // Ticking it again leaves it on the list until the next clearing.
    setItemChecked(store, WEEK, item(store, 'servilletas'), true);
    expect(shown(store)).toEqual(['✓ servilletas']);
    clearTicked(store, WEEK);
    expect(shown(store)).toEqual([]);

    expect(removeExtraItem(store, id)).toBe(true);
    expect(list(store)).toEqual([]);
  });

  it('adding again something put away makes a new item to buy', () => {
    const { store, deps } = setup();
    addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
    setItemChecked(store, WEEK, item(store, 'servilletas'), true);
    clearTicked(store, WEEK);

    addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
    expect(shown(store)).toEqual(['servilletas']);
    expect(list(store).filter((entry) => entry.cleared)).toHaveLength(1);
  });

  it('keeps the amount that was bought when the menu needed less at clearing', () => {
    const { store, deps, pastaId, dish } = setup();
    const pasta = addDish(store, { ...dish, recipeId: pastaId, servings: 8 }, deps);
    const placed = { day: 0, meal: 'lunch', course: 'main', days: 1 } as const;
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    updateDish(store, pasta, { ...placed, servings: 4 });
    clearTicked(store, WEEK);

    // 1 kg was bought, so 750 g is still covered and 1.25 kg is not.
    updateDish(store, pasta, { ...placed, servings: 6 });
    expect(item(store, 'pasta')).toMatchObject({ checked: true, cleared: true });
    updateDish(store, pasta, { ...placed, servings: 10 });
    expect(item(store, 'pasta')).toMatchObject({ checked: false, cleared: false });
  });

  it('brings a cleared line back unticked when the menu needs more', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    clearTicked(store, WEEK);

    addDish(store, { ...dish, recipeId: pastaId, day: 2 }, deps);
    expect(item(store, 'pasta')).toMatchObject({
      quantity: 1,
      unit: 'kg',
      checked: false,
      cleared: false,
    });

    // Ticking it again saves the new total and shows it as ticked.
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    expect(item(store, 'pasta')).toMatchObject({ checked: true, cleared: false });
  });

  it('unticking a cleared line puts it back on the list', () => {
    const { store, deps, pastaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    clearTicked(store, WEEK);
    setItemChecked(store, WEEK, item(store, 'pasta'), false);
    expect(shown(store)).toEqual(['pasta', 'sal']);
  });
});

describe('clearing on one device while ticking on another', () => {
  /** Two devices with the same week, and a clock to say who acts first. */
  function setupTwo() {
    let time = Date.UTC(2026, 11, 21);
    const now = () => ++time;
    const phone = createAppStore('phone', now);
    const laptop = createAppStore('laptop', now);
    const deps = testDeps();
    const recipeId = addRecipe(phone, pastaInput(), deps);
    const dish = { weekStart: WEEK, day: 0, meal: 'lunch', course: 'main', days: 1 } as const;
    const dishId = addDish(phone, { ...dish, recipeId, servings: 4 }, deps);
    for (const name of ['servilletas', 'café']) {
      addExtraItem(phone, WEEK, { name }, deps);
    }
    const tick = (store: AppStore, name: string, checked = true) =>
      setItemChecked(store, WEEK, item(store, name), checked);
    const resize = (store: AppStore, servings: number) =>
      updateDish(store, dishId, { day: 0, meal: 'lunch', course: 'main', days: 1, servings });
    tick(phone, 'pasta');
    tick(phone, 'servilletas');
    // An unticked row, not only a missing one.
    tick(phone, 'sal');
    tick(phone, 'sal', false);
    phone.merge(laptop);
    return { phone, laptop, tick, resize };
  }
  type Two = ReturnType<typeof setupTwo>;

  /** Runs both acts apart, in the given order, and merges starting from the given side. */
  function meet(two: Two, acts: readonly (() => void)[], from: 'phone' | 'laptop') {
    acts.forEach((act) => act());
    if (from === 'phone') {
      two.phone.merge(two.laptop);
    } else {
      two.laptop.merge(two.phone);
    }
    expectSame(two.phone, two.laptop);
  }

  describe.each([
    ['clearing first', 'phone'],
    ['clearing first', 'laptop'],
    ['ticking first', 'phone'],
    ['ticking first', 'laptop'],
  ] as const)('%s, merged from the %s', (order, from) => {
    const inOrder = (clear: () => void, tick: () => void) =>
      order === 'clearing first' ? [clear, tick] : [tick, clear];

    it('keeps new ticks of menu lines and extras on the list', () => {
      const two = setupTwo();
      const acts = inOrder(
        () => clearTicked(two.phone, WEEK),
        () => {
          two.tick(two.laptop, 'sal');
          two.tick(two.laptop, 'café');
        },
      );
      meet(two, acts, from);
      for (const name of ['sal', 'café']) {
        expect(item(two.phone, name)).toMatchObject({ checked: true, cleared: false });
      }
      for (const name of ['pasta', 'servilletas']) {
        expect(item(two.phone, name)).toMatchObject({ checked: true, cleared: true });
      }
    });

    it('keeps the tick of a line whose amount grew after it was put away', () => {
      const two = setupTwo();
      clearTicked(two.phone, WEEK);
      two.resize(two.phone, 8);
      two.phone.merge(two.laptop);
      expect(item(two.laptop, 'pasta')).toMatchObject({ quantity: 1, checked: false });

      const acts = inOrder(
        () => clearTicked(two.phone, WEEK),
        () => two.tick(two.laptop, 'pasta'),
      );
      meet(two, acts, from);
      expect(item(two.phone, 'pasta')).toMatchObject({ checked: true, cleared: false });
    });

    it('keeps the larger amount ticked elsewhere while a smaller one is cleared here', () => {
      const two = setupTwo();
      const acts = inOrder(
        () => clearTicked(two.phone, WEEK),
        () => {
          two.resize(two.laptop, 8);
          two.tick(two.laptop, 'pasta');
        },
      );
      meet(two, acts, from);
      expect(item(two.phone, 'pasta')).toMatchObject({ quantity: 1, checked: true });
    });

    it('an item unticked elsewhere goes back on the list, and can be ticked again', () => {
      const two = setupTwo();
      const acts = inOrder(
        () => clearTicked(two.phone, WEEK),
        () => {
          two.tick(two.laptop, 'servilletas', false);
          two.tick(two.laptop, 'pasta', false);
        },
      );
      meet(two, acts, from);
      for (const name of ['servilletas', 'pasta']) {
        expect(item(two.phone, name)).toMatchObject({ checked: false, cleared: false });
        two.tick(two.phone, name);
        expect(item(two.phone, name)).toMatchObject({ checked: true, cleared: false });
      }
    });
  });
});
