import { Hono } from 'hono';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { generateJson } from './json';
import { selectProvider, type ChefEnv } from './select';
import { ChefError, type ChefProvider } from './types';

export const MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export type Meal = (typeof MEALS)[number];

export const MAX_RECIPES = 80;
export const MAX_INGREDIENTS = 30;
export const MAX_TEXT = 200;
export const MAX_SERVINGS = 50;
/** Days run 0 (Monday) to 6 (Sunday), like the app's week. */
export const DAYS_IN_WEEK = 7;

export interface MenuRecipe {
  readonly id: string;
  readonly title: string;
  readonly cuisine: string;
  readonly course: string;
  readonly servings: number;
  /** Ingredient names only: they let CHEF reuse ingredients to shorten the grocery list. */
  readonly ingredients: readonly string[];
}

export interface MenuPreferences {
  readonly days: readonly number[];
  readonly meals: readonly Meal[];
  readonly servings: number;
  readonly cuisines: readonly string[];
  readonly restrictions: readonly string[];
  readonly note: string;
}

export interface MenuRequest {
  readonly recipes: readonly MenuRecipe[];
  readonly preferences: MenuPreferences;
}

export interface MenuItem {
  readonly day: number;
  readonly meal: Meal;
  readonly recipeId: string;
  readonly servings: number;
}

export interface MenuPlan {
  readonly items: readonly MenuItem[];
  readonly note: string;
}

type Parsed = Record<string, unknown>;

function isRecord(value: unknown): value is Parsed {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMeal(value: unknown): value is Meal {
  return MEALS.some((meal) => meal === value);
}

function isDay(value: unknown): value is number {
  return Number.isInteger(value) && typeof value === 'number' && value >= 0 && value < DAYS_IN_WEEK;
}

function isServings(value: unknown): value is number {
  return (
    Number.isInteger(value) && typeof value === 'number' && value >= 1 && value <= MAX_SERVINGS
  );
}

function text(value: unknown, required: boolean): string | null {
  if (typeof value !== 'string') return required ? null : '';
  const trimmed = value.trim();
  if (trimmed.length > MAX_TEXT || (required && trimmed.length === 0)) return null;
  return trimmed;
}

function textList(value: unknown, max: number): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) return null;
  const result: string[] = [];
  for (const item of value) {
    const parsed = text(item, true);
    if (parsed === null) return null;
    result.push(parsed);
  }
  return result;
}

function parseRecipe(value: unknown): MenuRecipe | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, true);
  const title = text(value.title, true);
  const ingredients = textList(value.ingredients, MAX_INGREDIENTS);
  if (id === null || title === null || ingredients === null) return null;
  if (!isServings(value.servings)) return null;
  return {
    id,
    title,
    cuisine: text(value.cuisine, false) ?? '',
    course: text(value.course, false) ?? '',
    servings: value.servings,
    ingredients,
  };
}

function parsePreferences(value: unknown): MenuPreferences | null {
  if (!isRecord(value)) return null;
  const { days, meals } = value;
  if (!Array.isArray(days) || days.length === 0 || !days.every(isDay)) return null;
  if (new Set(days).size !== days.length) return null;
  // Lunch ("comida") is the default meal.
  const mealList: unknown = meals === undefined ? ['lunch'] : meals;
  if (!Array.isArray(mealList) || mealList.length === 0 || !mealList.every(isMeal)) return null;
  if (new Set(mealList).size !== mealList.length) return null;
  const cuisines = textList(value.cuisines, 20);
  const restrictions = textList(value.restrictions, 20);
  const note = text(value.note, false);
  if (cuisines === null || restrictions === null || note === null) return null;
  const servings = value.servings === undefined ? 4 : value.servings;
  if (!isServings(servings)) return null;
  return {
    days: [...days].sort((a, b) => a - b),
    meals: mealList,
    servings,
    cuisines,
    restrictions,
    note,
  };
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

/**
 * Chosen cuisines are a rule, not a hint: with "mexicana" only, the week is all Mexican
 * (owner, 2026-12-20). With none chosen, CHEF is free to vary. Returns the recipes allowed.
 */
export function allowedRecipes(request: MenuRequest): readonly MenuRecipe[] {
  const wanted = request.preferences.cuisines.map(normalize);
  if (wanted.length === 0) return request.recipes;
  return request.recipes.filter((recipe) => wanted.includes(normalize(recipe.cuisine)));
}

/** Returns the validated request, or null when the body is not a usable menu request. */
export function parseMenuBody(body: unknown): MenuRequest | null {
  if (!isRecord(body) || !Array.isArray(body.recipes)) return null;
  if (body.recipes.length === 0 || body.recipes.length > MAX_RECIPES) return null;
  const recipes: MenuRecipe[] = [];
  for (const item of body.recipes) {
    const recipe = parseRecipe(item);
    if (!recipe) return null;
    recipes.push(recipe);
  }
  if (new Set(recipes.map((recipe) => recipe.id)).size !== recipes.length) return null;
  const preferences = parsePreferences(body.preferences);
  return preferences ? { recipes, preferences } : null;
}

/**
 * Checks the model reply against the request: only saved recipes, only the asked days
 * and meals, and no recipe twice in the same day and meal. Returns null when it breaks a rule.
 */
export function parseMenuReply(value: unknown, request: MenuRequest): MenuPlan | null {
  if (!isRecord(value) || !Array.isArray(value.items) || value.items.length === 0) return null;
  const known = new Set(allowedRecipes(request).map((recipe) => recipe.id));
  const { days, meals } = request.preferences;
  const seen = new Set<string>();
  const items: MenuItem[] = [];
  for (const raw of value.items) {
    if (!isRecord(raw) || !isDay(raw.day) || !isMeal(raw.meal)) return null;
    const { day, meal, recipeId } = raw;
    if (typeof recipeId !== 'string' || !known.has(recipeId)) return null;
    if (!days.includes(day) || !meals.includes(meal)) return null;
    const key = `${day}|${meal}|${recipeId}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const servings = raw.servings === undefined ? request.preferences.servings : raw.servings;
    if (!isServings(servings)) return null;
    items.push({ day, meal, recipeId, servings });
  }
  items.sort((a, b) => a.day - b.day || MEALS.indexOf(a.meal) - MEALS.indexOf(b.meal));
  return { items, note: text(value.note, false) ?? '' };
}

/** Recipes that appear on more than one day, so the app can warn that the week repeats. */
export function repeatedRecipeIds(plan: MenuPlan): string[] {
  const days = new Map<string, Set<number>>();
  for (const { recipeId, day } of plan.items) {
    days.set(recipeId, (days.get(recipeId) ?? new Set()).add(day));
  }
  return [...days].filter(([, set]) => set.size > 1).map(([id]) => id);
}

const MEAL_NAMES: Record<Meal, string> = {
  breakfast: 'desayuno',
  lunch: 'comida',
  dinner: 'cena',
};

/** CHEF plans only from the user's saved recipes; it never invents dishes. */
export const MENU_SYSTEM_PROMPT = [
  'Eres CHEF, un experto en cocina que planea el menú semanal del usuario.',
  'Usa SOLO las recetas guardadas que recibes, con su "id" exacto. Nunca inventes platillos ni ids.',
  'Responde únicamente con un objeto JSON: {"items":[{"day":0,"meal":"lunch","recipeId":"...","servings":4}],"note":"..."}.',
  'day va de 0 (lunes) a 6 (domingo); meal es "breakfast", "lunch" (comida) o "dinner" (cena).',
  'Llena cada día y comida pedidos. Puedes poner varios platillos en una comida (plato fuerte, guarnición, postre).',
  'Nunca repitas la misma receta en el mismo día y comida.',
  'Haz una semana equilibrada: varía los tipos de platillo y evita repetir recetas.',
  'Si el usuario no eligió cocinas, varía también las cocinas; si las eligió, usa únicamente recetas de esas cocinas.',
  'Si hay pocas recetas y debes repetir, repite en otros días y no seguidos.',
  'Aprovecha las sobras y los ingredientes compartidos entre platillos para acortar la lista de compras.',
  'Respeta las restricciones y la nota del usuario.',
  'En "note" escribe en español de México una explicación breve del menú, y menciona qué recetas se repiten o si faltan recetas para algún tiempo.',
].join(' ');

export function buildMenuPrompt({ recipes, preferences }: MenuRequest): string {
  return JSON.stringify({
    recetas: allowedRecipes({ recipes, preferences }),
    preferencias: {
      dias: preferences.days,
      comidas: preferences.meals.map((meal) => `${meal} (${MEAL_NAMES[meal]})`),
      porciones: preferences.servings,
      cocinas: preferences.cuisines,
      restricciones: preferences.restrictions,
      nota: preferences.note,
    },
  });
}

export interface MenuRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
}

type Bindings = GuardBindings & ChefEnv;

/** POST /chef/menu: plans a week from the saved recipes the app sends; one JSON reply, no streaming. */
export function createMenuRoutes({ fetcher, getProvider = selectProvider }: MenuRouteDeps = {}) {
  const routes = new Hono<{ Bindings: Bindings }>();

  routes.post('/menu', guestGuard('chef', fetcher), async (c) => {
    const request = parseMenuBody(await c.req.json().catch(() => null));
    if (!request) return c.json({ error: 'invalid_request' }, 400);
    if (allowedRecipes(request).length === 0) return c.json({ error: 'no_matching_recipes' }, 422);
    try {
      const provider = getProvider(c.env);
      const plan = await generateJson(
        provider,
        {
          system: MENU_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: buildMenuPrompt(request) }],
          maxTokens: 2000,
        },
        (value) => parseMenuReply(value, request),
      );
      return c.json({ ...plan, repeated: repeatedRecipeIds(plan) });
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      return c.json({ error: 'chef_unavailable' }, 502);
    }
  });

  return routes;
}
