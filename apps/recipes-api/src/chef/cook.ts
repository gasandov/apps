import { Hono } from 'hono';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { generateJson } from './json';
import { selectProvider, type ChefEnv } from './select';
import { ChefError, type ChefProvider } from './types';

export const MAX_HAVE = 30;
/** The app sends only its best local matches, so the request stays small. */
export const MAX_COOK_RECIPES = 10;
export const MAX_PICKS = 3;
export const MAX_INGREDIENTS = 30;
export const MAX_TEXT = 200;
export const MAX_TIP = 300;

export interface CookRecipe {
  readonly id: string;
  readonly title: string;
  readonly ingredients: readonly string[];
}

export interface CookRequest {
  readonly have: readonly string[];
  readonly recipes: readonly CookRecipe[];
}

export interface CookPick {
  readonly recipeId: string;
  readonly tip: string;
}

export interface CookReply {
  readonly picks: readonly CookPick[];
}

type Parsed = Record<string, unknown>;

function isRecord(value: unknown): value is Parsed {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed.length > max ? null : trimmed;
}

function textList(value: unknown, max: number, required: boolean): string[] | null {
  if (!Array.isArray(value) || value.length > max || (required && value.length === 0)) return null;
  const result: string[] = [];
  for (const item of value) {
    const parsed = text(item, MAX_TEXT);
    if (parsed === null) return null;
    result.push(parsed);
  }
  return result;
}

function parseRecipe(value: unknown): CookRecipe | null {
  if (!isRecord(value)) return null;
  const id = text(value.id, MAX_TEXT);
  const title = text(value.title, MAX_TEXT);
  const ingredients = textList(value.ingredients, MAX_INGREDIENTS, false);
  return id === null || title === null || ingredients === null ? null : { id, title, ingredients };
}

/** Returns the validated request, or null when the body is not a usable one. */
export function parseCookBody(body: unknown): CookRequest | null {
  if (!isRecord(body) || !Array.isArray(body.recipes)) return null;
  if (body.recipes.length === 0 || body.recipes.length > MAX_COOK_RECIPES) return null;
  const have = textList(body.have, MAX_HAVE, true);
  if (have === null) return null;
  const recipes: CookRecipe[] = [];
  for (const item of body.recipes) {
    const recipe = parseRecipe(item);
    if (!recipe) return null;
    recipes.push(recipe);
  }
  if (new Set(recipes.map((recipe) => recipe.id)).size !== recipes.length) return null;
  return { have, recipes };
}

/** Checks the model reply: 1 to 3 picks, only recipes the app sent, each once, each with a tip. */
export function parseCookReply(value: unknown, request: CookRequest): CookReply | null {
  if (!isRecord(value) || !Array.isArray(value.picks)) return null;
  if (value.picks.length === 0 || value.picks.length > MAX_PICKS) return null;
  const known = new Set(request.recipes.map((recipe) => recipe.id));
  const seen = new Set<string>();
  const picks: CookPick[] = [];
  for (const raw of value.picks) {
    if (!isRecord(raw)) return null;
    const recipeId = typeof raw.recipeId === 'string' ? raw.recipeId : '';
    const tip = text(raw.tip, MAX_TIP);
    if (!known.has(recipeId) || seen.has(recipeId) || tip === null) return null;
    seen.add(recipeId);
    picks.push({ recipeId, tip });
  }
  return { picks };
}

/** CHEF only chooses among the saved recipes it is given; it never invents dishes. */
export const COOK_SYSTEM_PROMPT = [
  'Eres CHEF, un experto en cocina que ayuda al usuario a decidir qué cocinar con los ingredientes que tiene.',
  'Recibes los ingredientes que el usuario tiene ("tengo") y algunas de sus recetas guardadas, cada una con su "id" exacto.',
  'Elige hasta 3 recetas de la lista. Usa SOLO esos ids. Nunca inventes recetas ni ids.',
  'Entiende sinónimos regionales (por ejemplo jitomate y tomate, cilantro y culantro).',
  'Para cada receta escribe un consejo corto en español de México (máximo 2 frases): por qué conviene y, si falta algún ingrediente, con qué sustituirlo.',
  'Responde únicamente con un objeto JSON: {"picks":[{"recipeId":"...","tip":"..."}]}.',
].join(' ');

export function buildCookPrompt({ have, recipes }: CookRequest): string {
  return JSON.stringify({ tengo: have, recetas: recipes });
}

export interface CookRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
}

type Bindings = GuardBindings & ChefEnv;

/** POST /chef/cook: picks up to 3 of the saved recipes the app sends, with a short tip each. One JSON reply. */
export function createCookRoutes({ fetcher, getProvider = selectProvider }: CookRouteDeps = {}) {
  const routes = new Hono<{ Bindings: Bindings }>();

  routes.post('/cook', guestGuard('chef', fetcher), async (c) => {
    const request = parseCookBody(await c.req.json().catch(() => null));
    if (!request) return c.json({ error: 'invalid_request' }, 400);
    try {
      const provider = getProvider(c.env);
      const reply = await generateJson(
        provider,
        {
          system: COOK_SYSTEM_PROMPT,
          messages: [{ role: 'user', content: buildCookPrompt(request) }],
          maxTokens: 800,
        },
        (value) => parseCookReply(value, request),
      );
      return c.json(reply);
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      return c.json({ error: 'chef_unavailable' }, 502);
    }
  });

  return routes;
}
