import { createAppStore } from '../create-store';
import {
  addDish,
  mealOutRowId,
  setMealOut,
  weekMealsOutFromTables,
  dishFromTables,
  menuIdForWeek,
  clearWeek,
  removeDish,
  updateDish,
  weekDishesFromTables,
} from '../menus';
import { addRecipe, deleteRecipe } from '../recipes';
import { pastaInput, testDeps } from './helpers';

function setup() {
  const store = createAppStore();
  const deps = testDeps();
  const recipeId = addRecipe(store, pastaInput(), deps);
  const newDish = {
    weekStart: '2026-12-21',
    day: 2,
    meal: 'lunch' as const,
    course: 'main',
    recipeId,
    servings: 6,
    days: 1,
  };
  return { store, deps, recipeId, newDish };
}

function tables(store: ReturnType<typeof createAppStore>) {
  return { menuItems: store.getTable('menuItems'), recipes: store.getTable('recipes') };
}

describe('addDish', () => {
  it('creates the week menu once and adds the dish to it', () => {
    const { store, deps, recipeId, newDish } = setup();
    const first = addDish(store, newDish, deps);
    addDish(store, { ...newDish, day: 3 }, deps);

    expect(store.getRowIds('menus')).toEqual([menuIdForWeek('2026-12-21')]);
    expect(store.getRow('menus', 'week-2026-12-21')).toEqual({
      weekStart: '2026-12-21',
      generatedBy: 'user',
    });
    expect(dishFromTables(first, tables(store))).toEqual({
      id: first,
      day: 2,
      meal: 'lunch',
      course: 'main',
      servings: 6,
      days: 1,
      recipeId,
      title: 'Pasta con jitomate',
      photoUri: '',
    });
  });

  it('refuses bad input', () => {
    const { store, deps, newDish } = setup();
    expect(() => addDish(store, { ...newDish, weekStart: '2026-12-22' }, deps)).toThrow('Monday');
    expect(() => addDish(store, { ...newDish, recipeId: 'nope' }, deps)).toThrow('saved recipes');
    expect(() => addDish(store, { ...newDish, day: 7 }, deps)).toThrow('day');
    expect(() => addDish(store, { ...newDish, servings: 0 }, deps)).toThrow('servings');
    expect(() => addDish(store, { ...newDish, servings: 1.5 }, deps)).toThrow('servings');
    expect(() => addDish(store, { ...newDish, course: ' ' }, deps)).toThrow('course');
    expect(store.getRowIds('menuItems')).toEqual([]);
    expect(store.getRowIds('menus')).toEqual([]);
  });
});

describe('updateDish and removeDish', () => {
  it('moves a dish and changes its course and servings', () => {
    const { store, deps, newDish } = setup();
    const id = addDish(store, newDish, deps);
    expect(
      updateDish(store, id, { day: 5, meal: 'dinner', course: 'side', servings: 2, days: 1 }),
    ).toBe(true);
    expect(dishFromTables(id, tables(store))).toMatchObject({
      day: 5,
      meal: 'dinner',
      course: 'side',
      servings: 2,
    });
  });

  it('refuses a bad change and keeps the dish as it was', () => {
    const { store, deps, newDish } = setup();
    const id = addDish(store, newDish, deps);
    expect(() =>
      updateDish(store, id, { day: -1, meal: 'lunch', course: 'main', servings: 2, days: 1 }),
    ).toThrow();
    expect(store.getCell('menuItems', id, 'day')).toBe(2);
  });

  it('reports dishes that do not exist', () => {
    const { store } = setup();
    expect(
      updateDish(store, 'nope', { day: 0, meal: 'lunch', course: 'main', servings: 2, days: 1 }),
    ).toBe(false);
    expect(removeDish(store, 'nope')).toBe(false);
  });

  it('removes a dish', () => {
    const { store, deps, newDish } = setup();
    const id = addDish(store, newDish, deps);
    expect(removeDish(store, id)).toBe(true);
    expect(store.getRowIds('menuItems')).toEqual([]);
  });
});

describe('weekDishesFromTables', () => {
  it("lists only the week's dishes whose recipe still exists", () => {
    const { store, deps, newDish } = setup();
    const kept = addDish(store, newDish, deps);
    addDish(store, { ...newDish, weekStart: '2026-12-28' }, deps);
    const otherRecipe = addRecipe(store, pastaInput({ title: 'Flan' }), deps);
    addDish(store, { ...newDish, recipeId: otherRecipe }, deps);
    deleteRecipe(store, otherRecipe);

    const outsideWeek = addDish(store, newDish, deps);
    // A day outside the week can only arrive through sync, which checks types, not ranges.
    store.setCell('menuItems', outsideWeek, 'day', 9);

    expect(weekDishesFromTables('2026-12-21', tables(store)).map((dish) => dish.id)).toEqual([
      kept,
    ]);
  });
});

describe('dishes over several days', () => {
  it('saves how many days a dish is eaten and refuses one past Sunday', () => {
    const { store, deps, newDish } = setup();
    const id = addDish(store, { ...newDish, day: 4, days: 3 }, deps);
    expect(dishFromTables(id, tables(store))).toMatchObject({ day: 4, days: 3 });
    expect(() => addDish(store, { ...newDish, day: 4, days: 4 }, deps)).toThrow('days');
    expect(() => addDish(store, { ...newDish, days: 0 }, deps)).toThrow('days');
    expect(() => addDish(store, { ...newDish, days: 1.5 }, deps)).toThrow('days');
    expect(() =>
      updateDish(store, id, { day: 6, meal: 'lunch', course: 'main', servings: 2, days: 2 }),
    ).toThrow('days');
  });
});

describe('saved dishes without days', () => {
  it('count as one day, from the schema default', () => {
    const { store, recipeId } = setup();
    // A row saved before multi-day dishes existed has no `days` cell.
    store.setRow('menuItems', 'old', {
      menuId: 'week-2026-12-21',
      day: 1,
      meal: 'lunch',
      course: 'main',
      recipeId,
      servings: 4,
    });
    store.setRow('menus', 'week-2026-12-21', { weekStart: '2026-12-21', generatedBy: 'user' });
    expect(dishFromTables('old', tables(store))?.days).toBe(1);
  });
});

describe('eating out', () => {
  const week = '2026-12-21';

  it('marks and clears a meal, creating the week menu', () => {
    const { store } = setup();
    setMealOut(store, week, 6, 'lunch', true);
    expect(store.hasRow('menus', 'week-2026-12-21')).toBe(true);
    expect([...weekMealsOutFromTables(week, store.getTable('mealsOut'))]).toEqual(['6-lunch']);
    // Marking twice keeps one mark.
    setMealOut(store, week, 6, 'lunch', true);
    expect(store.getRowIds('mealsOut')).toEqual([mealOutRowId(week, 6, 'lunch')]);
    setMealOut(store, week, 6, 'lunch', false);
    expect(store.getRowIds('mealsOut')).toEqual([]);
  });

  it('keeps marks of other weeks and meals apart', () => {
    const { store } = setup();
    setMealOut(store, week, 0, 'lunch', true);
    setMealOut(store, week, 0, 'dinner', true);
    setMealOut(store, '2026-12-28', 0, 'lunch', true);
    expect([...weekMealsOutFromTables(week, store.getTable('mealsOut'))].sort()).toEqual([
      '0-dinner',
      '0-lunch',
    ]);
  });

  it('is cleared when a dish is planned on that meal, including its later days', () => {
    const { store, deps, newDish } = setup();
    setMealOut(store, week, 2, 'lunch', true);
    setMealOut(store, week, 3, 'lunch', true);
    setMealOut(store, week, 3, 'dinner', true);
    const id = addDish(store, { ...newDish, day: 2, days: 2 }, deps);
    expect(store.getRowIds('mealsOut')).toEqual([mealOutRowId(week, 3, 'dinner')]);

    setMealOut(store, week, 5, 'lunch', true);
    updateDish(store, id, { day: 5, meal: 'lunch', course: 'main', servings: 6, days: 1 });
    expect(store.getRowIds('mealsOut')).toEqual([mealOutRowId(week, 3, 'dinner')]);
  });

  it('refuses a bad week or day', () => {
    const { store } = setup();
    expect(() => setMealOut(store, '2026-12-22', 0, 'lunch', true)).toThrow('Monday');
    expect(() => setMealOut(store, week, 7, 'lunch', true)).toThrow('Day');
  });
});

describe('clearWeek', () => {
  it('removes the dishes and eating-out marks of that week only', () => {
    const { store, deps, newDish } = setup();
    addDish(store, newDish, deps);
    addDish(store, { ...newDish, day: 3 }, deps);
    addDish(store, { ...newDish, weekStart: '2026-12-28' }, deps);
    setMealOut(store, '2026-12-21', 0, 'dinner', true);
    setMealOut(store, '2026-12-28', 0, 'dinner', true);

    expect(clearWeek(store, '2026-12-21')).toBe(2);

    expect(weekDishesFromTables('2026-12-21', tables(store))).toHaveLength(0);
    expect(store.getRowIds('mealsOut')).toEqual([mealOutRowId('2026-12-28', 0, 'dinner')]);
    expect(weekDishesFromTables('2026-12-28', tables(store))).toHaveLength(1);
  });
});
