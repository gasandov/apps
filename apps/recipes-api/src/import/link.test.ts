import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { ChefError, type ChefProvider } from '../chef/types';
import { createImportLinkRoutes, parseImportLinkBody } from './link';
import { SourceError, type PostSource } from './source/types';

const recipe = JSON.stringify({
  found: true,
  title: 'Hotcakes',
  servings: 4,
  ingredients: [{ quantity: 1, unit: 'cup', name: 'harina', note: '' }],
  steps: ['Mezcla.'],
});
const URL = 'https://www.facebook.com/reel/1';

function setup({
  caption = 'Hotcakes',
  postError,
  usageUsd = 0.1,
  allowed = true,
  providerError = false,
}: {
  caption?: string;
  postError?: SourceError;
  usageUsd?: number;
  allowed?: boolean;
  providerError?: boolean;
} = {}) {
  const calls = { posts: 0, consumed: 0 };
  const provider: ChefProvider = {
    name: 'fake',
    generate: async () => {
      if (providerError) throw new ChefError('down');
      return recipe;
    },
  };
  const source: PostSource = {
    name: 'fake',
    getPost: async () => {
      calls.posts += 1;
      if (postError) throw postError;
      return { caption, videoUrl: null };
    },
    getComments: async () => [],
  };
  const counter = {
    idFromName: (name: string) => name,
    get: () => ({
      fetch: async () => {
        calls.consumed += 1;
        return Response.json({ allowed, remaining: allowed ? 2 : 0 });
      },
    }),
  };
  const fetcher: typeof fetch = async (input) =>
    String(input).includes('/users/me/limits')
      ? Response.json({ data: { current: { monthlyUsageUsd: usageUsd } } })
      : Response.json({ success: true });
  const app = new Hono();
  app.route(
    '/import',
    createImportLinkRoutes({ fetcher, getProvider: () => provider, getSource: () => source }),
  );
  const post = (body: unknown) =>
    app.request(
      '/import/link',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Device-Id': '123e4567-e89b-12d3-a456-426614174000',
          'X-Turnstile-Token': 't',
        },
        body: JSON.stringify(body),
      },
      { DEVICE_COUNTER: counter, TURNSTILE_SECRET: 's', AI: {}, APIFY_API_TOKEN: 'a' },
    );
  return { post, calls };
}

describe('parseImportLinkBody', () => {
  it('reads a post link', () => expect(parseImportLinkBody({ url: ` ${URL} ` })).toBe(URL));
  it.each([null, {}, { url: 5 }, { url: 'nope' }, { url: 'ftp://x.com/a' }])('rejects %j', (body) =>
    expect(parseImportLinkBody(body)).toBeNull(),
  );
});

describe('POST /import/link', () => {
  it('answers with the draft found in the post', async () => {
    const { post, calls } = setup();
    const res = await post({ url: URL });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'complete' });
    expect(calls.consumed).toBe(1);
  });

  it('answers none when the post has no recipe', async () => {
    const { post } = setup({ caption: '' });
    const res = await post({ url: URL });
    expect(await res.json()).toEqual({ status: 'none', draft: null, missing: [] });
  });

  it('rejects a body without a usable link', async () => {
    const { post, calls } = setup();
    expect((await post({ url: 'nope' })).status).toBe(400);
    expect(calls.posts).toBe(0);
  });

  it('pauses for everyone once the month budget is spent, before counting the device', async () => {
    const { post, calls } = setup({ usageUsd: 4 });
    const res = await post({ url: URL });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'auto_import_paused' });
    expect(calls).toEqual({ posts: 0, consumed: 0 });
  });

  it('answers 429 when the device has no imports left', async () => {
    const { post, calls } = setup({ allowed: false });
    const res = await post({ url: URL });
    expect(res.status).toBe(429);
    expect(calls.posts).toBe(0);
  });

  it.each([
    ['not_found', 404, 'post_not_found'],
    ['unsupported', 400, 'unsupported_link'],
    ['unavailable', 502, 'source_unavailable'],
  ] as const)('maps source error %s', async (code, status, error) => {
    const { post } = setup({ postError: new SourceError(code, 'x') });
    const res = await post({ url: URL });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error });
  });

  it('answers 502 when CHEF is unavailable', async () => {
    const { post } = setup({ providerError: true });
    const res = await post({ url: URL });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'chef_unavailable' });
  });
});
