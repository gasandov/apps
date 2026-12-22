import { SourceError, type PostSource, type SourcePost } from './types';

const API = 'https://api.apify.com/v2/acts';
const POSTS_ACTOR = 'apify~facebook-posts-scraper';
const COMMENTS_ACTOR = 'apify~facebook-comments-scraper';
/** Spending caps per run in USD, about 3x what a run cost in tests (0.006 and 0.0135). */
const POSTS_MAX_CHARGE = 0.02;
const COMMENTS_MAX_CHARGE = 0.05;
const TIMEOUT_MS = 30_000;

export interface ApifyEnv {
  /** Worker secret; never commit it. */
  readonly APIFY_API_TOKEN?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Follows `keys` through nested objects; undefined when any step is missing. */
function dig(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isFacebookUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.watch';
  } catch {
    return false;
  }
}

/** Maps one item of the Apify Facebook posts scraper. */
export function mapPost(item: unknown): SourcePost {
  const legacy = dig(
    item,
    'short_form_video_context',
    'playback_video',
    'videoDeliveryLegacyFields',
  );
  const videoUrl =
    text(dig(legacy, 'browser_native_hd_url')) || text(dig(legacy, 'browser_native_sd_url'));
  return { caption: text(dig(item, 'message', 'text')), videoUrl: videoUrl || null };
}

/** Maps the items of the Apify Facebook comments scraper to plain texts, skipping empty ones. */
export function mapComments(items: readonly unknown[], limit: number): string[] {
  return items
    .map((item) => text(dig(item, 'text')))
    .filter(Boolean)
    .slice(0, limit);
}

export function createApifySource(env: ApifyEnv, fetcher: typeof fetch = fetch): PostSource {
  async function run(actor: string, maxCharge: number, input: object): Promise<unknown[]> {
    const token = env.APIFY_API_TOKEN;
    if (!token) throw new SourceError('unavailable', 'Apify token is not set');
    try {
      const response = await fetcher(
        `${API}/${actor}/run-sync-get-dataset-items?maxTotalChargeUsd=${maxCharge}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(input),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (!response.ok) throw new SourceError('unavailable', `Apify answered ${response.status}`);
      const items: unknown = await response.json();
      return Array.isArray(items) ? items : [];
    } catch (error) {
      if (error instanceof SourceError) throw error;
      throw new SourceError('unavailable', 'Apify could not be reached');
    }
  }

  function requireFacebook(url: string) {
    if (!isFacebookUrl(url)) throw new SourceError('unsupported', 'Not a Facebook link');
  }

  return {
    name: 'apify',
    async getPost(url) {
      requireFacebook(url);
      const items = await run(POSTS_ACTOR, POSTS_MAX_CHARGE, {
        startUrls: [{ url }],
        resultsLimit: 1,
      });
      if (items.length === 0) throw new SourceError('not_found', 'No post returned');
      return mapPost(items[0]);
    },
    async getComments(url, limit) {
      requireFacebook(url);
      const items = await run(COMMENTS_ACTOR, COMMENTS_MAX_CHARGE, {
        startUrls: [{ url }],
        resultsLimit: limit,
      });
      return mapComments(items, limit);
    },
  };
}
