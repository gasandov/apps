import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createWorkersAiProvider } from '../chef/workers-ai';
import type { ChefProvider, ChefRequest } from '../chef/types';
import { createImportImageRoutes, MAX_IMAGE_BYTES, toBase64 } from './image';

const reply = JSON.stringify({
  found: true,
  title: 'Hotcakes',
  servings: 4,
  ingredients: [{ quantity: 1, unit: 'cup', name: 'harina', note: '' }],
  steps: ['Mezcla.'],
});

function setup(replies: string[], remaining = 2) {
  let call = 0;
  const seen: ChefRequest[] = [];
  const provider: ChefProvider = {
    name: 'fake',
    generate: async (request) => {
      seen.push(request);
      return replies[Math.min(call++, replies.length - 1)] ?? '';
    },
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
    createImportImageRoutes({
      fetcher: async () => Response.json({ success: true }),
      getProvider: () => provider,
    }),
  );
  const post = (form: FormData) =>
    app.request(
      '/import/image',
      {
        method: 'POST',
        headers: {
          'X-Device-Id': '123e4567-e89b-12d3-a456-426614174000',
          'X-Turnstile-Token': 't',
        },
        body: form,
      },
      { DEVICE_COUNTER: counter, TURNSTILE_SECRET: 's' },
    );
  return { post, seen };
}

function formWith(
  file: File | string | null,
  url: string | null = 'https://www.instagram.com/p/abc/',
) {
  const form = new FormData();
  if (file !== null) form.set('image', file);
  if (url !== null) form.set('url', url);
  return form;
}

const png = (size = 10, type = 'image/png') => new File([new Uint8Array(size)], 'a.png', { type });

describe('POST /import/image', () => {
  it('sends the image to the provider and returns the draft', async () => {
    const { post, seen } = setup([reply]);
    const res = await post(formWith(png()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'complete' });
    expect(seen[0]?.image?.mediaType).toBe('image/png');
    expect(seen[0]?.image?.base64).toBe(toBase64(new Uint8Array(10)));
  });

  it.each([
    ['no image', formWith(null)],
    ['image sent as text', formWith('hola')],
    ['unsupported type', formWith(png(10, 'image/gif'))],
    ['an empty file', formWith(png(0))],
    ['a file over 5 MB', formWith(png(MAX_IMAGE_BYTES + 1))],
    ['bad link', formWith(png(), 'hola')],
    ['a non-http link', formWith(png(), 'javascript:alert(1)')],
  ])('answers 400 for %s', async (_name, form) => {
    const { post, seen } = setup([reply]);
    expect((await post(form)).status).toBe(400);
    expect(seen).toHaveLength(0);
  });

  it('accepts exactly 5 MB', async () => {
    const { post } = setup([reply]);
    expect((await post(formWith(png(MAX_IMAGE_BYTES)))).status).toBe(200);
  });

  it('answers 200 with status none when no recipe is seen', async () => {
    const { post } = setup(['{"found":false}']);
    const res = await post(formWith(png()));
    expect(await res.json()).toEqual({ status: 'none', draft: null, missing: [] });
  });

  it('retries bad JSON once, then answers 502', async () => {
    const { post, seen } = setup(['no json']);
    expect((await post(formWith(png()))).status).toBe(502);
    expect(seen).toHaveLength(2);
  });

  it('answers 429 when the daily limit is reached', async () => {
    const { post } = setup([reply], -1);
    expect((await post(formWith(png()))).status).toBe(429);
  });
});

describe('Workers AI vision input', () => {
  const image = { mediaType: 'image/png', base64: 'AAA' } as const;
  const request = { system: 's', messages: [{ role: 'user', content: 'q' }], image } as const;

  function capture(key: 'llama' | 'mistral') {
    const calls: { model: string; input: unknown }[] = [];
    const ai = {
      run: async (model: string, input: unknown) => {
        calls.push({ model, input });
        return { response: 'ok' };
      },
    };
    return { provider: createWorkersAiProvider(ai, key), calls };
  }

  it('llama uses the vision model with the image beside the messages', async () => {
    const { provider, calls } = capture('llama');
    await provider.generate(request);
    expect(calls[0]?.model).toBe('@cf/meta/llama-3.2-11b-vision-instruct');
    expect(calls[0]?.input).toMatchObject({ image: 'data:image/png;base64,AAA' });
  });

  it('mistral puts the image inside the last message', async () => {
    const { provider, calls } = capture('mistral');
    await provider.generate(request);
    expect(JSON.stringify(calls[0]?.input)).toContain(
      '"image_url":{"url":"data:image/png;base64,AAA"}',
    );
  });

  it('reads the OpenAI-style reply the vision model returns', async () => {
    const ai = {
      run: async () => ({ choices: [{ message: { content: 'hola' } }] }),
    };
    expect(await createWorkersAiProvider(ai, 'llama').generate(request)).toBe('hola');
  });

  it('keeps the text model when there is no image', async () => {
    const { provider, calls } = capture('llama');
    await provider.generate({ system: 's', messages: [{ role: 'user', content: 'q' }] });
    expect(calls[0]?.model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  });
});
