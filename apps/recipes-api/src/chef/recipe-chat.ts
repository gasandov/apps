import { Hono } from 'hono';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { parseChatBody } from './chat';
import { selectProvider, type ChefEnv } from './select';
import { ChefError, type ChefProvider } from './types';

export const MAX_RECIPE_LINES = 60;
export const MAX_LINE_LENGTH = 500;
export const MAX_TITLE_LENGTH = 200;

/** The one saved recipe a question is about; the app sends it, so CHEF never has to guess. */
export interface ChatRecipe {
  readonly title: string;
  readonly servings: number;
  readonly ingredients: readonly string[];
  readonly steps: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function lines(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > MAX_RECIPE_LINES) return null;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    const text = item.trim();
    if (text.length === 0 || text.length > MAX_LINE_LENGTH) return null;
    result.push(text);
  }
  return result;
}

/** Returns the validated recipe, or null when it is not usable. */
export function parseChatRecipe(value: unknown): ChatRecipe | null {
  if (!isRecord(value)) return null;
  const title = typeof value.title === 'string' ? value.title.trim() : '';
  if (title === '' || title.length > MAX_TITLE_LENGTH) return null;
  const { servings } = value;
  if (typeof servings !== 'number' || !Number.isFinite(servings) || servings <= 0) return null;
  const ingredients = lines(value.ingredients);
  const steps = lines(value.steps);
  if (ingredients === null || steps === null || ingredients.length === 0) return null;
  return { title, servings, ingredients, steps };
}

/** Returns the recipe and conversation, or null when the body is not a usable request. */
export function parseRecipeChatBody(body: unknown) {
  if (!isRecord(body)) return null;
  const recipe = parseChatRecipe(body.recipe);
  const messages = parseChatBody(body);
  return recipe && messages ? { recipe, messages } : null;
}

/** CHEF answers about this one recipe only; it never swaps in a different dish. */
export function recipeChatPrompt(recipe: ChatRecipe): string {
  return [
    'Eres CHEF, un experto en cocina. El usuario te pregunta sobre UNA receta que guardó.',
    'Responde siempre en español de México, con unidades métricas (g, ml) y tazas o cucharadas.',
    'Responde solo con base en esta receta: ajustes, sustituciones, técnicas, tiempos, conservación o si se puede hacer sin algún ingrediente o utensilio.',
    'Nunca propongas ni inventes otra receta; si algo no se puede con esta receta, dilo y sugiere el ajuste más cercano.',
    'Si la pregunta no tiene que ver con esta receta, di amablemente que solo puedes ayudar con ella.',
    'Sé claro y breve.',
    `Receta: ${JSON.stringify(recipe)}`,
  ].join(' ');
}

export interface RecipeChatRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
}

type Bindings = GuardBindings & ChefEnv;

/** POST /chef/recipe-chat: one reply to a question about the saved recipe the app sends. */
export function createRecipeChatRoutes({
  fetcher,
  getProvider = selectProvider,
}: RecipeChatRouteDeps = {}) {
  const routes = new Hono<{ Bindings: Bindings }>();

  routes.post('/recipe-chat', guestGuard('chef', fetcher), async (c) => {
    const request = parseRecipeChatBody(await c.req.json().catch(() => null));
    if (!request) return c.json({ error: 'invalid_request' }, 400);
    try {
      const provider = getProvider(c.env);
      const reply = await provider.generate({
        system: recipeChatPrompt(request.recipe),
        messages: request.messages,
      });
      return c.json({ reply });
    } catch (error) {
      if (!(error instanceof ChefError)) throw error;
      return c.json({ error: 'chef_unavailable' }, 502);
    }
  });

  return routes;
}
