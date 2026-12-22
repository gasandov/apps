import { cleanPostUrl } from '@apps/shared';
import { createMiddleware } from 'hono/factory';
import { Hono } from 'hono';
import { selectProvider, type ChefEnv } from '../chef/select';
import { ChefError, type ChefProvider } from '../chef/types';
import { guestGuard, type GuardBindings } from '../guard/middleware';
import { isImportPaused, USAGE_CACHE_MS, type BudgetEnv } from './budget';
import { findRecipe } from './pipeline';
import { createApifySource } from './source/apify';
import { SourceError, type PostSource } from './source/types';
import { transcribeWithWhisper, type Transcriber } from './video';

type Bindings = GuardBindings & ChefEnv & BudgetEnv;

/** Reads `{ url }`: a usable post link, or null. */
export function parseImportLinkBody(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('url' in body)) return null;
  return typeof body.url === 'string' ? cleanPostUrl(body.url) : null;
}

export interface ImportLinkRouteDeps {
  /** Used for Turnstile, the Apify usage check and the Apify source. */
  readonly fetcher?: typeof fetch;
  readonly getProvider?: (env: ChefEnv) => ChefProvider;
  readonly getSource?: (env: Bindings, fetcher?: typeof fetch) => PostSource;
  readonly transcribe?: Transcriber;
}

/** POST /import/link: `{ url }` of a public Facebook or Instagram post. Nothing is stored. */
export function createImportLinkRoutes({
  fetcher,
  getProvider = selectProvider,
  getSource = createApifySource,
  transcribe = transcribeWithWhisper,
}: ImportLinkRouteDeps = {}) {
  const routes = new Hono<{ Bindings: Bindings }>();

  // Last answer of the usage check, kept per Worker instance; at worst one instance is a minute behind.
  let cached: { paused: boolean; at: number } | undefined;

  // Runs before the guard so that a paused month does not use up the device's daily imports.
  const budget = createMiddleware<{ Bindings: Bindings }>(async (c, next) => {
    const now = Date.now();
    if (!cached || now - cached.at > USAGE_CACHE_MS) {
      cached = { paused: await isImportPaused(c.env, fetcher), at: now };
    }
    if (cached.paused) return c.json({ error: 'auto_import_paused' }, 503);
    await next();
  });

  routes.post('/link', budget, guestGuard('import', fetcher), async (c) => {
    const url = parseImportLinkBody(await c.req.json().catch(() => null));
    if (url === null) return c.json({ error: 'invalid_request' }, 400);
    try {
      const { reply } = await findRecipe(url, {
        source: getSource(c.env, fetcher),
        provider: getProvider(c.env),
        ai: c.env.AI,
        transcribe,
        fetcher,
      });
      return c.json(reply);
    } catch (error) {
      if (error instanceof SourceError) {
        if (error.code === 'not_found') return c.json({ error: 'post_not_found' }, 404);
        if (error.code === 'unsupported') return c.json({ error: 'unsupported_link' }, 400);
        return c.json({ error: 'source_unavailable' }, 502);
      }
      if (error instanceof ChefError) return c.json({ error: 'chef_unavailable' }, 502);
      throw error;
    }
  });

  return routes;
}
