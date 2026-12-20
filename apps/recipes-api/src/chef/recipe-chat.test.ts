import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  createRecipeChatRoutes,
  parseChatRecipe,
  parseRecipeChatBody,
  recipeChatPrompt,
} from './recipe-chat';
import { ChefError, type ChefProvider, type ChefRequest } from './types';

const DEVICE = '123e4567-e89b-12d3-a456-426614174000';
const headers = {
  'X-Device-Id': DEVICE,
  'X-Turnstile-Token': 't',
  'Content-Type': 'application/json',
};
const recipe = {
  title: 'Pollo al horno',
  servings: 4,
  ingredients: ['1 pollo', '2 limones'],
  steps: ['Hornear 50 minutos.'],
};
const body = { recipe, messages: [{ role: 'user', content: '¿Puedo hacerlo sin horno?' }] };

function setup(provider: ChefProvider, allowed = true) {
  const seen: ChefRequest[] = [];
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: async () => Response.json({ allowed, remaining: allowed ? 9 : 0 }) }),
  };
  const routes = createRecipeChatRoutes({
    fetcher: async () => Response.json({ success: true }),
    getProvider: () => ({
      name: provider.name,
      generate: (request) => {
        seen.push(request);
        return provider.generate(request);
      },
    }),
  });
  const app = new Hono();
  app.route('/chef', routes);
  const post = (payload: unknown) =>
    app.request(
      '/chef/recipe-chat',
      { method: 'POST', headers, body: JSON.stringify(payload) },
      { DEVICE_COUNTER: counter, TURNSTILE_SECRET: 's' },
    );
  return { post, seen };
}

const ok: ChefProvider = { name: 'fake', generate: async () => 'Sí, en sartén tapada.' };

describe('parseChatRecipe', () => {
  it('accepts a recipe with ingredients', () => {
    expect(parseChatRecipe(recipe)).toEqual(recipe);
  });

  it.each([
    ['not an object', 'x'],
    ['no title', { ...recipe, title: ' ' }],
    ['bad servings', { ...recipe, servings: 0 }],
    ['no ingredients', { ...recipe, ingredients: [] }],
    ['non-text step', { ...recipe, steps: [1] }],
    ['too many lines', { ...recipe, steps: Array.from({ length: 61 }, () => 'x') }],
  ])('rejects %s', (_name, value) => {
    expect(parseChatRecipe(value)).toBeNull();
  });
});

describe('parseRecipeChatBody', () => {
  it('needs both a recipe and a conversation', () => {
    expect(parseRecipeChatBody(body)?.recipe.title).toBe('Pollo al horno');
    expect(parseRecipeChatBody({ recipe })).toBeNull();
    expect(parseRecipeChatBody({ messages: body.messages })).toBeNull();
  });
});

describe('recipeChatPrompt', () => {
  it('carries the recipe and forbids other dishes', () => {
    const prompt = recipeChatPrompt(recipe);
    expect(prompt).toContain('Pollo al horno');
    expect(prompt).toContain('Nunca propongas ni inventes otra receta');
  });
});

describe('POST /chef/recipe-chat', () => {
  it('answers about the recipe', async () => {
    const { post, seen } = setup(ok);
    const res = await post(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: 'Sí, en sartén tapada.' });
    expect(seen[0].system).toContain('Pollo al horno');
    expect(seen[0].messages).toEqual(body.messages);
  });

  it('rejects a bad body with 400', async () => {
    const res = await setup(ok).post({ messages: body.messages });
    expect(res.status).toBe(400);
  });

  it('stops at the daily limit', async () => {
    const res = await setup(ok, false).post(body);
    expect(res.status).toBe(429);
  });

  it('answers 502 when the model fails', async () => {
    const failing: ChefProvider = {
      name: 'bad',
      generate: async () => {
        throw new ChefError('down');
      },
    };
    const res = await setup(failing).post(body);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'chef_unavailable' });
  });
});
