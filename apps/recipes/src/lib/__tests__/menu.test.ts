import {
  courseForRecipe,
  findRepeatedDish,
  toggleDishDay,
  courseLabel,
  isCourse,
  homeDays,
  isEatenOn,
  maxDishDays,
  mealOutKey,
  type MenuDish,
  planWeek,
  visibleMeals,
  weekColumns,
} from '../menu';

const NO_EXTRA_MEALS = { showBreakfast: false, showDinner: false };

function dish(overrides: Partial<MenuDish>): MenuDish {
  return {
    id: 'd1',
    day: 0,
    meal: 'lunch',
    course: 'main',
    servings: 4,
    days: 1,
    recipeId: 'r1',
    title: 'Mole',
    photoUri: '',
    ...overrides,
  };
}

describe('courseForRecipe', () => {
  it('maps a recipe course to the menu course', () => {
    expect(courseForRecipe('Plato fuerte')).toBe('main');
    expect(courseForRecipe('Guarnición')).toBe('side');
    expect(courseForRecipe('postre')).toBe('dessert');
    expect(courseForRecipe('Sopa')).toBe('soup');
    expect(courseForRecipe('Crema de elote')).toBe('soup');
    expect(courseForRecipe('Entrada')).toBe('starter');
    expect(courseForRecipe('Agua fresca')).toBe('drink');
  });

  it('splits words on punctuation too', () => {
    expect(courseForRecipe('Postre/Bebida')).toBe('dessert');
    expect(courseForRecipe('Sopa, caldo')).toBe('soup');
  });

  it('matches whole words, so "te" is not found inside other words', () => {
    expect(courseForRecipe('Caliente')).toBe('main');
  });

  it('defaults to plato fuerte', () => {
    expect(courseForRecipe('')).toBe('main');
    expect(courseForRecipe('Desayuno')).toBe('main');
  });
});

describe('isCourse', () => {
  it('knows the course codes', () => {
    expect(isCourse('dessert')).toBe(true);
    expect(isCourse('Postre')).toBe(false);
  });
});

describe('courseLabel', () => {
  it('shows known courses in Spanish and other text as it is', () => {
    expect(courseLabel('side')).toBe('Guarnición');
    expect(courseLabel('Botana')).toBe('Botana');
  });
});

describe('visibleMeals', () => {
  it('shows only comida by default', () => {
    expect(visibleMeals(NO_EXTRA_MEALS, [])).toEqual(['lunch']);
  });

  it('adds desayuno and cena when turned on, in order', () => {
    expect(visibleMeals({ showBreakfast: true, showDinner: true }, [])).toEqual([
      'breakfast',
      'lunch',
      'dinner',
    ]);
  });

  it('keeps a meal that already has dishes, even when turned off', () => {
    expect(visibleMeals(NO_EXTRA_MEALS, ['dinner'])).toEqual(['lunch', 'dinner']);
  });
});

describe('planWeek', () => {
  it('always has seven days with the visible meals', () => {
    const week = planWeek([], NO_EXTRA_MEALS);
    expect(week).toHaveLength(7);
    expect(week.map((day) => day.day)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(week[3]?.meals).toEqual([{ meal: 'lunch', eatingOut: false, dishes: [] }]);
  });

  it('puts each dish in its day and meal, in serving order then by name', () => {
    const dishes = [
      dish({ id: 'a', course: 'dessert', title: 'Flan' }),
      dish({ id: 'b', course: 'main', title: 'Pollo' }),
      dish({ id: 'c', course: 'Botanas de CHEF', title: 'Totopos' }),
      dish({ id: 'd', course: 'soup', title: 'Sopa de fideo' }),
      dish({ id: 'e', course: 'main', title: 'Enchiladas' }),
      dish({ id: 'f', day: 2, meal: 'dinner', title: 'Tacos' }),
    ];
    const week = planWeek(dishes, NO_EXTRA_MEALS);
    const monday = week[0]?.meals.find((meal) => meal.meal === 'lunch');
    expect(monday?.dishes.map((item) => item.id)).toEqual(['d', 'e', 'b', 'a', 'c']);
    expect(week[2]?.meals.map((meal) => meal.meal)).toEqual(['lunch', 'dinner']);
    expect(week[2]?.meals[1]?.dishes.map((item) => item.id)).toEqual(['f']);
  });
});

describe('weekColumns', () => {
  it('shows one day per row on phones, more on wider screens', () => {
    expect(weekColumns(390)).toBe(1);
    expect(weekColumns(600)).toBe(2);
    expect(weekColumns(900)).toBe(3);
    expect(weekColumns(1280)).toBe(3);
  });
});

describe('dishes over several days', () => {
  it('knows which days a dish is eaten', () => {
    const dish = { day: 1, days: 3 };
    expect([0, 1, 2, 3, 4].map((day) => isEatenOn(dish, day))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  });

  it('cannot last past Sunday', () => {
    expect(maxDishDays(0)).toBe(7);
    expect(maxDishDays(4)).toBe(3);
    expect(maxDishDays(6)).toBe(1);
  });

  it('shows a dish on each day, as leftovers after the first', () => {
    const week = planWeek([dish({ id: 'a', day: 0, days: 3 })], NO_EXTRA_MEALS);
    const lunches = week.map((day) => day.meals[0]?.dishes.map((item) => item.leftover));
    expect(lunches).toEqual([[false], [true], [true], [], [], [], []]);
  });

  it('keeps a dish that starts on a day apart from leftovers of an earlier one', () => {
    const week = planWeek(
      [
        dish({ id: 'a', day: 0, days: 2, title: 'Mole' }),
        dish({ id: 'b', day: 1, title: 'Pozole', course: 'soup' }),
      ],
      NO_EXTRA_MEALS,
    );
    expect(week[1]?.meals[0]?.dishes.map((item) => [item.id, item.leftover])).toEqual([
      ['b', false],
      ['a', true],
    ]);
  });
});

describe('homeDays', () => {
  it('counts the days of a dish not marked out for its meal', () => {
    const dishDays = { day: 1, days: 4, meal: 'lunch' } as const;
    expect(homeDays(dishDays, new Set())).toBe(4);
    expect(homeDays(dishDays, new Set([mealOutKey(2, 'lunch'), mealOutKey(4, 'lunch')]))).toBe(2);
    expect(homeDays(dishDays, new Set([mealOutKey(2, 'dinner'), mealOutKey(6, 'lunch')]))).toBe(4);
  });
});

describe('eating out', () => {
  it('shows a marked meal as eating out, with no dishes', () => {
    const week = planWeek([], NO_EXTRA_MEALS, new Set([mealOutKey(6, 'lunch')]));
    expect(week[6]?.meals).toEqual([{ meal: 'lunch', eatingOut: true, dishes: [] }]);
    expect(week[5]?.meals[0]?.eatingOut).toBe(false);
  });

  it('marks only that meal', () => {
    const settings = { showBreakfast: false, showDinner: true };
    const week = planWeek([], settings, new Set([mealOutKey(2, 'dinner')]));
    expect(week[2]?.meals.map((meal) => [meal.meal, meal.eatingOut])).toEqual([
      ['lunch', false],
      ['dinner', true],
    ]);
  });
});

describe('toggleDishDay', () => {
  it('stretches the run forward, filling gaps', () => {
    expect(toggleDishDay({ day: 0, days: 1 }, 2)).toEqual({ day: 0, days: 3 });
  });

  it('stretches the run backward', () => {
    expect(toggleDishDay({ day: 2, days: 2 }, 0)).toEqual({ day: 0, days: 4 });
  });

  it('moves the start when the first day is unticked', () => {
    expect(toggleDishDay({ day: 0, days: 3 }, 0)).toEqual({ day: 1, days: 2 });
  });

  it('ends the run before another unticked day', () => {
    expect(toggleDishDay({ day: 0, days: 4 }, 2)).toEqual({ day: 0, days: 2 });
  });

  it('keeps the last ticked day', () => {
    expect(toggleDishDay({ day: 3, days: 1 }, 3)).toEqual({ day: 3, days: 1 });
  });
});

describe('findRepeatedDish', () => {
  const dish = (overrides: Partial<MenuDish>): MenuDish => ({
    id: 'a',
    day: 0,
    meal: 'lunch',
    course: 'dessert',
    servings: 4,
    days: 2,
    recipeId: 'r1',
    title: 'Arroz con leche',
    photoUri: '',
    ...overrides,
  });
  const candidate = { recipeId: 'r1', meal: 'lunch', day: 1, days: 1 } as const;

  it('finds the same recipe and meal on a shared day', () => {
    expect(findRepeatedDish([dish({})], candidate)?.id).toBe('a');
  });

  it('ignores other recipes, meals, days and the dish being edited', () => {
    expect(findRepeatedDish([dish({ recipeId: 'r2' })], candidate)).toBeUndefined();
    expect(findRepeatedDish([dish({ meal: 'dinner' })], candidate)).toBeUndefined();
    expect(findRepeatedDish([dish({ day: 2 })], candidate)).toBeUndefined();
    expect(findRepeatedDish([dish({})], candidate, 'a')).toBeUndefined();
  });
});
