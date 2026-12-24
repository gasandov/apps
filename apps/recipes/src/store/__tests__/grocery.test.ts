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
import { addRecipe, deleteRecipe, updateRecipe } from '../recipes';
import { pastaInput, testDeps } from './helpers';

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

  it('hides ticked menu lines and deletes ticked extras', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    addDish(store, { ...dish, recipeId: pastaId }, deps);
    addDish(store, { ...dish, recipeId: salsaId }, deps);
    const extraId = addExtraItem(store, WEEK, { name: 'servilletas' }, deps);
    addExtraItem(store, WEEK, { name: 'café' }, deps);
    setItemChecked(store, WEEK, item(store, 'pasta'), true);
    setItemChecked(store, WEEK, item(store, 'servilletas'), true);

    expect(clearTicked(store, WEEK)).toBe(2);
    expect(shown(store)).toEqual(['jitomates', 'sal', 'café']);
    expect(store.hasRow('groceryItems', extraId)).toBe(false);
    // Still bought, just put away.
    expect(item(store, 'pasta')).toMatchObject({ checked: true, cleared: true });
    // Nothing left to clear.
    expect(clearTicked(store, WEEK)).toBe(0);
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

  it('deletes unticked rows, keeps ticks of lines off the menu, and leaves other weeks alone', () => {
    const { store, deps, pastaId, salsaId, dish } = setup();
    const salsa = addDish(store, { ...dish, recipeId: salsaId }, deps);
    addDish(store, { ...dish, recipeId: pastaId, weekStart: NEXT_WEEK }, deps);
    setItemChecked(store, WEEK, item(store, 'jitomates'), true);
    setItemChecked(store, WEEK, item(store, 'Sal'), false);
    setItemChecked(store, NEXT_WEEK, item(store, 'pasta', NEXT_WEEK), true);
    removeDish(store, salsa);

    expect(clearTicked(store, WEEK)).toBe(0);
    expect(store.hasRow('groceryItems', groceryItemId(WEEK, 'sal|none'))).toBe(false);
    expect(item(store, 'pasta', NEXT_WEEK).checked).toBe(true);
    // The salsa comes back: its tick is still there.
    addDish(store, { ...dish, recipeId: salsaId }, deps);
    expect(item(store, 'jitomates').checked).toBe(true);
  });
});
