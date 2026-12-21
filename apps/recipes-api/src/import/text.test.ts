import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { ChefProvider } from '../chef/types';
import { createImportTextRoutes, parseImportReply, parseImportTextBody } from './text';

const body = { url: 'https://www.instagram.com/p/abc/', text: 'Hotcakes: 1 taza de harina...' };

describe('parseImportTextBody', () => {
  it.each([
    ['empty text', { ...body, text: '  ' }],
    ['text too long', { ...body, text: 'a'.repeat(8001) }],
    ['not a link', { ...body, url: 'hola' }],
    ['non-http link', { ...body, url: 'javascript:alert(1)' }],
    ['not an object', 'hi'],
  ])('rejects %s', (_name, input) => {
    expect(parseImportTextBody(input)).toBeNull();
  });

  it.each([
    ['missing', undefined],
    ['blank', '   '],
  ])('accepts a %s link as no link', (_n, url) => {
    expect(parseImportTextBody({ url, text: 'hola' })).toEqual({ url: '', text: 'hola' });
  });

  it('trims a valid body', () => {
    expect(parseImportTextBody({ url: ` ${body.url} `, text: ' hola ' })).toEqual({
      url: body.url,
      text: 'hola',
    });
  });
});

const full = {
  found: true,
  title: 'Hotcakes',
  servings: 4,
  prepMinutes: 10,
  cookMinutes: 15,
  ingredients: [
    { quantity: 1, unit: 'cup', name: 'harina', note: '' },
    { quantity: 2, unit: null, name: 'huevos' },
  ],
  steps: ['Mezcla todo.', 'Cocina en sartén.'],
};

describe('parseImportReply', () => {
  it('reports a complete draft', () => {
    const reply = parseImportReply(full);
    expect(reply?.status).toBe('complete');
    expect(reply?.draft?.ingredients[1]).toEqual({
      quantity: 2,
      unit: null,
      name: 'huevos',
      note: '',
    });
  });

  it('reports partial with the missing fields', () => {
    const reply = parseImportReply({ ...full, servings: null, steps: [] });
    expect(reply?.status).toBe('partial');
    expect(reply?.missing).toEqual(['servings', 'steps']);
  });

  it('keeps the post tips in notes', () => {
    expect(parseImportReply({ ...full, notes: ' Usa leche evaporada. ' })?.draft?.notes).toBe(
      'Usa leche evaporada.',
    );
    expect(parseImportReply(full)?.draft?.notes).toBe('');
  });

  it('flags a missing title', () => {
    expect(parseImportReply({ ...full, title: ' ' })?.missing).toEqual(['title']);
  });

  it('keeps an unknown unit in the note', () => {
    const reply = parseImportReply({
      ...full,
      ingredients: [{ quantity: 1, unit: 'manojo', name: 'cilantro' }],
    });
    expect(reply?.draft?.ingredients[0]).toEqual({
      quantity: 1,
      unit: null,
      name: 'cilantro',
      note: 'manojo',
    });
  });

  it('maps Spanish unit words to codes and keeps the quantity', () => {
    const reply = parseImportReply({
      ...full,
      ingredients: [
        { quantity: 4.5, unit: 'tazas', name: 'leche' },
        { quantity: 0.75, unit: 'cdita', name: 'vainilla' },
      ],
    });
    expect(reply?.draft?.ingredients).toEqual([
      { quantity: 4.5, unit: 'cup', name: 'leche', note: '' },
      { quantity: 0.75, unit: 'tsp', name: 'vainilla', note: '' },
    ]);
  });

  it('drops invalid numbers and blank lines', () => {
    const reply = parseImportReply({
      ...full,
      servings: -2,
      prepMinutes: 1.5,
      steps: ['  ', 'Sirve.'],
    });
    expect(reply?.draft).toMatchObject({ servings: null, prepMinutes: null, steps: ['Sirve.'] });
  });

  it.each([
    ['found false', { found: false }],
    ['found but nothing usable', { found: true, title: 'Algo', ingredients: [], steps: [] }],
  ])('reports none for %s', (_name, input) => {
    expect(parseImportReply(input)).toEqual({ status: 'none', draft: null, missing: [] });
  });

  it.each([
    ['no found flag', { title: 'x' }],
    ['not an object', 'x'],
  ])('rejects %s', (_name, input) => {
    expect(parseImportReply(input)).toBeNull();
  });
});

function setup(replies: string[], remaining = 2) {
  let call = 0;
  const provider: ChefProvider = {
    name: 'fake',
    generate: async () => replies[Math.min(call++, replies.length - 1)] ?? '',
  };
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () =>
        Response.json(
          remaining < 0 ? { allowed: false, remaining: 0 } : { allowed: true, remaining },
        ),
    }),
  };
  const app = new Hono();
  app.route(
    '/import',
    createImportTextRoutes({
      fetcher: async () => Response.json({ success: true }),
      getProvider: () => provider,
    }),
  );
  return (payload: unknown) =>
    app.request(
      '/import/text',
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

describe('POST /import/text', () => {
  it('returns a complete draft', async () => {
    const res = await setup([JSON.stringify(full)])(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'complete' });
  });

  it('answers 200 with status none when no recipe is found', async () => {
    const res = await setup([JSON.stringify({ found: false })])(body);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'none', draft: null, missing: [] });
  });

  it('retries once on bad JSON', async () => {
    expect((await setup(['nope', JSON.stringify(full)])(body)).status).toBe(200);
  });

  it('answers 502 when the model keeps failing', async () => {
    expect((await setup(['nope'])(body)).status).toBe(502);
  });

  it('answers 400 for a bad request', async () => {
    expect((await setup([JSON.stringify(full)])({ url: 'x', text: 'y' })).status).toBe(400);
  });

  it('answers 429 when the daily import limit is reached', async () => {
    const res = await setup([JSON.stringify(full)], -1)(body);
    expect(res.status).toBe(429);
  });
});
