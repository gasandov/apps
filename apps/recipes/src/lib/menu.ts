import { es } from '@/i18n/es';
import { normalizeForSearch } from '@/lib/recipe-search';

import { DAYS_IN_WEEK } from './week';

/** Meals of a day, in order: breakfast, lunch and dinner. Lunch (comida) is always on. */
export const MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export type Meal = (typeof MEALS)[number];

/**
 * Courses of a meal, in the order they are served. A dish's course is stored
 * as one of these codes; any other text (e.g. from CHEF later) is shown as is,
 * after the known courses.
 */
export const COURSES = ['starter', 'soup', 'main', 'side', 'dessert', 'drink'] as const;
export type Course = (typeof COURSES)[number];

export const DEFAULT_COURSE: Course = 'main';

export function isCourse(value: string): value is Course {
  return COURSES.some((course) => course === value);
}

/** A dish course as users see it: "Plato fuerte" for `main`; any other text as it is. */
export function courseLabel(course: string): string {
  return isCourse(course) ? es.menu.courses[course] : course;
}

/** Words in a recipe's "Tipo de platillo" that point to each course, normalized. */
const COURSE_WORDS: Readonly<Record<Course, readonly string[]>> = {
  starter: ['entrada', 'botana', 'antojito', 'aperitivo', 'ensalada'],
  soup: ['sopa', 'crema', 'caldo', 'consome', 'pozole'],
  main: ['plato fuerte', 'platillo principal', 'principal', 'fuerte'],
  side: ['guarnicion', 'acompanamiento', 'arroz', 'frijoles'],
  dessert: ['postre', 'dulce', 'pastel'],
  drink: ['bebida', 'agua', 'jugo', 'licuado', 'cafe', 'te'],
};

/**
 * The course a recipe most likely fills, from its free-text "Tipo de
 * platillo" ("Guarnición" → side). Plato fuerte when nothing matches.
 */
export function courseForRecipe(recipeCourse: string): Course {
  const text = normalizeForSearch(recipeCourse);
  if (text === '') {
    return DEFAULT_COURSE;
  }
  // Any punctuation separates words too: "Postre/Bebida", "Sopa,".
  const words = text.split(/[^a-z0-9]+/);
  const found = COURSES.find((course) =>
    COURSE_WORDS[course].some((word) =>
      word.includes(' ') ? text.includes(word) : words.includes(word),
    ),
  );
  return found ?? DEFAULT_COURSE;
}

/** Which optional meals the user turned on in Settings. */
export type MealSettings = Readonly<{ showBreakfast: boolean; showDinner: boolean }>;

/** The meals to show: lunch always, breakfast and dinner when turned on or already planned. */
export function visibleMeals(settings: MealSettings, plannedMeals: readonly Meal[]): Meal[] {
  return MEALS.filter(
    (meal) =>
      meal === 'lunch' ||
      plannedMeals.includes(meal) ||
      (meal === 'breakfast' ? settings.showBreakfast : settings.showDinner),
  );
}

/** One planned dish, with what the menu shows of its recipe. */
export type MenuDish = Readonly<{
  id: string;
  day: number;
  meal: Meal;
  course: string;
  /** Servings for each day the dish is eaten. */
  servings: number;
  /** How many days in a row it is eaten, from `day`: cooked once, then leftovers. */
  days: number;
  recipeId: string;
  title: string;
  photoUri: string;
}>;

/** A dish as one day shows it: `leftover` on the days after it was cooked. */
export type PlannedDish = MenuDish & Readonly<{ leftover: boolean }>;

export type PlannedMeal = Readonly<{
  meal: Meal;
  /** True when this meal is marked «Comemos fuera»; it then has no dishes. */
  eatingOut: boolean;
  dishes: readonly PlannedDish[];
}>;
export type PlannedDay = Readonly<{ day: number; meals: readonly PlannedMeal[] }>;

function courseOrder(course: string): number {
  const index = COURSES.findIndex((code) => code === course);
  return index === -1 ? COURSES.length : index;
}

function compareDishes(a: MenuDish, b: MenuDish): number {
  return (
    courseOrder(a.course) - courseOrder(b.course) ||
    a.title.localeCompare(b.title, 'es') ||
    a.id.localeCompare(b.id)
  );
}

/** The most days a dish starting on `day` can last: it can't go past Sunday. */
export function maxDishDays(day: number): number {
  return DAYS_IN_WEEK - day;
}

/**
 * Ticks or unticks `tapped` in a dish's days. The days stay one run from the
 * cooking day: ticking a day outside the run stretches it (filling the gap),
 * unticking the first day moves the start, and unticking any other day ends
 * the run before it. The last ticked day can't be unticked.
 */
export function toggleDishDay(
  dish: Readonly<{ day: number; days: number }>,
  tapped: number,
): { day: number; days: number } {
  const last = dish.day + dish.days - 1;
  if (tapped < dish.day) {
    return { day: tapped, days: last - tapped + 1 };
  }
  if (tapped > last) {
    return { day: dish.day, days: tapped - dish.day + 1 };
  }
  if (dish.days === 1) {
    return dish;
  }
  if (tapped === dish.day) {
    return { day: dish.day + 1, days: dish.days - 1 };
  }
  return { day: dish.day, days: tapped - dish.day };
}

/** The dish already on the menu that `candidate` would repeat: same recipe and meal on a shared day. */
export function findRepeatedDish(
  dishes: readonly MenuDish[],
  candidate: Readonly<{ recipeId: string; meal: Meal; day: number; days: number }>,
  ignoreId?: string,
): MenuDish | undefined {
  return dishes.find(
    (dish) =>
      dish.id !== ignoreId &&
      dish.recipeId === candidate.recipeId &&
      dish.meal === candidate.meal &&
      dish.day < candidate.day + candidate.days &&
      candidate.day < dish.day + dish.days,
  );
}

/** True when a dish is eaten on `day`: the day it is cooked or one of its leftover days. */
export function isEatenOn(dish: Pick<MenuDish, 'day' | 'days'>, day: number): boolean {
  return day >= dish.day && day < dish.day + dish.days;
}

/** How many of a dish's days are eaten at home: those not marked «Comemos fuera» for its meal. */
export function homeDays(
  dish: Pick<MenuDish, 'day' | 'days' | 'meal'>,
  mealsOut: ReadonlySet<string>,
): number {
  let count = 0;
  for (let day = dish.day; day < dish.day + dish.days; day++) {
    if (!mealsOut.has(mealOutKey(day, dish.meal))) {
      count++;
    }
  }
  return count;
}

/** The key of one meal of one day, used to look up its «Comemos fuera» mark. */
export function mealOutKey(day: number, meal: Meal): string {
  return `${day}-${meal}`;
}

/**
 * The week laid out for the menu screen: seven days, each with the visible
 * meals, and each meal's dishes in serving order (entrada, sopa, plato
 * fuerte, guarnición, postre, bebida), then by name. A dish that lasts
 * several days shows on each of them, as a leftover after the first. A meal
 * in `mealsOut` (keys from `mealOutKey`) is shown as eating out, with no dishes.
 */
export function planWeek(
  dishes: readonly MenuDish[],
  settings: MealSettings,
  mealsOut: ReadonlySet<string> = new Set(),
): PlannedDay[] {
  const meals = visibleMeals(
    settings,
    dishes.map((dish) => dish.meal),
  );
  return Array.from({ length: DAYS_IN_WEEK }, (_, day) => ({
    day,
    meals: meals.map((meal) => {
      const eatingOut = mealsOut.has(mealOutKey(day, meal));
      return {
        meal,
        eatingOut,
        dishes: eatingOut
          ? []
          : dishes
              .filter((dish) => dish.meal === meal && isEatenOn(dish, day))
              .sort(compareDishes)
              .map((dish) => ({ ...dish, leftover: day > dish.day })),
      };
    }),
  }));
}

/**
 * How many days sit side by side on the menu screen for a page `width` points
 * wide (the page, not the window: see `pageWidth`): one on phones, two on
 * laptops, three on wide screens.
 */
export function weekColumns(width: number): number {
  if (width >= 900) {
    return 3;
  }
  return width >= 600 ? 2 : 1;
}
