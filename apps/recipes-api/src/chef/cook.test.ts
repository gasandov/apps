import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createCookRoutes, parseCookBody, parseCookReply, type CookRequest } from './cook';
import type { ChefProvider } from './types';

const recipe = (id: string) => ({ id, title: `Receta ${id}`, ingredients: ['huevo', 'queso'] });
const body = { have: ['huevo'], recipes: [recipe('a'), recipe('b')] };

function validRequest(): CookRequest {
  const parsed = parseCookBody(body);
  if (!parsed) throw new Error('The test body should be valid');
  return parsed;
}
const request = validRequest();

describe('parseCookBody', () => {
  it.each([
    ['no ingredients', { ...body, have: [] }],
    ['no recipes', { ...body, recipes: [] }],
    [
      'too many recipes',
      { ...body, recipes: Array.from({ length: 11 }, (_, i) => recipe(`r${i}`)) },
    ],
    ['duplicate ids', { ...body, recipes: [recipe('a'), recipe('a')] }],
    ['blank ingredient', { ...body, have: ['  '] }],
    ['not an object', 'hi'],
  ])('rejects %s', (_name, input) => {
    expect(parseCookBody(input)).toBeNull();
  });

  it('accepts a valid request', () => {
    expect(request.have).toEqual(['huevo']);
  });
});

describe('parseCookReply', () => {
  const pick = (recipeId: string, tip = 'Buena opción.') => ({ recipeId, tip });

  it('accepts picks of the given recipes', () => {
    expect(parseCookReply({ picks: [pick('b'), pick('a', ' ok ')] }, request)?.picks).toEqual([
      pick('b'),
      pick('a', 'ok'),
    ]);
  });

  it.each([
    ['unknown recipe', [pick('zzz')]],
    ['same recipe twice', [pick('a'), pick('a')]],
    ['more than 3', [pick('a'), pick('b'), pick('c'), pick('d')]],
    ['no tip', [{ recipeId: 'a' }]],
    ['empty', []],
  ])('rejects %s', (_name, picks) => {
    expect(parseCookReply({ picks }, request)).toBeNull();
  });
});

function setup(replies: string[]) {
  let call = 0;
  const provider: ChefProvider = {
    name: 'fake',
    generate: async () => replies[Math.min(call++, replies.length - 1)] ?? '',
  };
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({ fetch: async () => Response.json({ allowed: true, remaining: 9 }) }),
  };
  const app = new Hono();
  app.route(
    '/chef',
    createCookRoutes({
      fetcher: async () => Response.json({ success: true }),
      getProvider: () => provider,
    }),
  );
  return (payload: unknown) =>
    app.request(
      '/chef/cook',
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

const good = JSON.stringify({ picks: [{ recipeId: 'a', tip: 'Cambia el queso por panela.' }] });

describe('POST /chef/cook', () => {
  it('returns the picks', async () => {
    const res = await setup([good])(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      picks: [{ recipeId: 'a', tip: 'Cambia el queso por panela.' }],
    });
  });

  it('retries once when the first reply invents a recipe', async () => {
    const bad = JSON.stringify({ picks: [{ recipeId: 'invented', tip: 'x' }] });
    expect((await setup([bad, good])(body)).status).toBe(200);
  });

  it('answers 502 when the model keeps breaking the rules', async () => {
    expect((await setup(['nope'])(body)).status).toBe(502);
  });

  it('answers 400 for a bad request', async () => {
    expect((await setup([good])({ have: [] })).status).toBe(400);
  });
});
