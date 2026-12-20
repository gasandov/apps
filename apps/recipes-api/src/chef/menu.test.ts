import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import {
  allowedRecipes,
  buildMenuPrompt,
  createMenuRoutes,
  parseMenuBody,
  parseMenuReply,
  repeatedRecipeIds,
  type MenuRequest,
} from './menu';
import { ChefError, type ChefProvider } from './types';

const recipe = (id: string) => ({
  id,
  title: `Receta ${id}`,
  cuisine: 'mexicana',
  course: 'main',
  servings: 4,
  ingredients: ['cebolla'],
});
const body = {
  recipes: [recipe('a'), recipe('b'), recipe('c')],
  preferences: { days: [2, 0, 1], servings: 2 },
};
function validRequest(): MenuRequest {
  const parsed = parseMenuBody(body);
  if (!parsed) throw new Error('The test body should be valid');
  return parsed;
}
const request = validRequest();

describe('parseMenuBody', () => {
  it('accepts a request, defaulting to comida and sorting days', () => {
    expect(request.preferences.meals).toEqual(['lunch']);
    expect(request.preferences.days).toEqual([0, 1, 2]);
  });

  it.each([
    ['no recipes', { ...body, recipes: [] }],
    ['duplicate recipe ids', { ...body, recipes: [recipe('a'), recipe('a')] }],
    [
      'too many recipes',
      { ...body, recipes: Array.from({ length: 81 }, (_, i) => recipe(`r${i}`)) },
    ],
    ['bad day', { ...body, preferences: { days: [7] } }],
    ['repeated day', { ...body, preferences: { days: [1, 1] } }],
    ['bad meal', { ...body, preferences: { days: [1], meals: ['brunch'] } }],
    ['bad servings', { ...body, preferences: { days: [1], servings: 0 } }],
    ['not an object', 'hi'],
  ])('rejects %s', (_name, input) => {
    expect(parseMenuBody(input)).toBeNull();
  });
});

describe('parseMenuReply', () => {
  const item = (day: number, recipeId: string) => ({ day, meal: 'lunch', recipeId });

  it('accepts saved recipes, fills default servings and sorts', () => {
    const plan = parseMenuReply({ items: [item(1, 'b'), item(0, 'a')], note: ' ok ' }, request);
    expect(plan?.items).toEqual([
      { day: 0, meal: 'lunch', recipeId: 'a', servings: 2 },
      { day: 1, meal: 'lunch', recipeId: 'b', servings: 2 },
    ]);
    expect(plan?.note).toBe('ok');
  });

  it.each([
    ['unknown recipe', [item(0, 'zzz')]],
    ['day not asked', [item(5, 'a')]],
    ['meal not asked', [{ day: 0, meal: 'dinner', recipeId: 'a' }]],
    ['same recipe twice in the same day and meal', [item(0, 'a'), item(0, 'a')]],
    ['empty', []],
  ])('rejects %s', (_name, items) => {
    expect(parseMenuReply({ items }, request)).toBeNull();
  });

  it('allows the same recipe on different days', () => {
    const plan = parseMenuReply({ items: [item(0, 'a'), item(1, 'a')] }, request);
    expect(plan && repeatedRecipeIds(plan)).toEqual(['a']);
  });
});

describe('cuisine rule', () => {
  const mixed = parseMenuBody({
    recipes: [
      { ...recipe('m'), cuisine: 'Mexicana' },
      { ...recipe('t'), cuisine: 'tailandesa' },
    ],
    preferences: { days: [0], cuisines: ['mexicána'] },
  });

  it('keeps only the chosen cuisines, ignoring case and accents', () => {
    expect(mixed && allowedRecipes(mixed).map((r) => r.id)).toEqual(['m']);
  });

  it('rejects a reply with a recipe of another cuisine', () => {
    const reply = { items: [{ day: 0, meal: 'lunch', recipeId: 't' }] };
    expect(mixed && parseMenuReply(reply, mixed)).toBeNull();
  });

  it('allows every recipe when no cuisine is chosen', () => {
    expect(allowedRecipes(request)).toHaveLength(3);
  });

  it('answers 422 when no saved recipe matches', async () => {
    const res = await setup([good])({
      ...body,
      preferences: { days: [0], cuisines: ['japonesa'] },
    });
    expect(res.status).toBe(422);
  });
});

describe('buildMenuPrompt', () => {
  it('sends ingredients and the meal names', () => {
    const prompt = buildMenuPrompt(request);
    expect(prompt).toContain('cebolla');
    expect(prompt).toContain('comida');
  });
});

function setup(replies: string[] | Error) {
  let call = 0;
  const provider: ChefProvider = {
    name: 'fake',
    generate: async () => {
      if (replies instanceof Error) throw replies;
      return replies[Math.min(call++, replies.length - 1)] ?? '';
    },
  };
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: async () => Response.json({ allowed: true, remaining: 9 }) }),
  };
  const app = new Hono();
  app.route(
    '/chef',
    createMenuRoutes({
      fetcher: async () => Response.json({ success: true }),
      getProvider: () => provider,
    }),
  );
  return (payload: unknown) =>
    app.request(
      '/chef/menu',
      {
        method: 'POST',
        headers: {
          'X-Device-Id': '123e4567-e89b-12d3-a456-426614174000',
          'X-Turnstile-Token': 't',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      },
      { DEVICE_COUNTER: counter, TURNSTILE_SECRET: 's' },
    );
}

const good = JSON.stringify({
  items: [
    { day: 0, meal: 'lunch', recipeId: 'a' },
    { day: 1, meal: 'lunch', recipeId: 'a' },
  ],
  note: 'Repite la receta a.',
});

describe('POST /chef/menu', () => {
  it('returns the plan and the repeated recipes', async () => {
    const res = await setup([good])(body);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ repeated: ['a'], note: 'Repite la receta a.' });
  });

  it('retries once when the first reply breaks a rule', async () => {
    const bad = JSON.stringify({ items: [{ day: 0, meal: 'lunch', recipeId: 'invented' }] });
    expect((await setup([bad, good])(body)).status).toBe(200);
  });

  it('answers 502 when the model keeps failing', async () => {
    expect((await setup(['nope'])(body)).status).toBe(502);
    expect((await setup(new ChefError('down'))(body)).status).toBe(502);
  });

  it('answers 400 for a bad body', async () => {
    expect((await setup([good])({ recipes: [] })).status).toBe(400);
  });
});
