import { createActorRunner, dig, text, type ApifyEnv } from './apify-http';
import {
  INSTAGRAM_ACTOR,
  INSTAGRAM_MAX_CHARGE,
  isErrorItem,
  isInstagramUrl,
  mapInstagramComments,
  mapInstagramPost,
} from './apify-instagram';
import { SourceError, type PostSource, type SourcePost } from './types';

export type { ApifyEnv } from './apify-http';

const POSTS_ACTOR = 'apify~facebook-posts-scraper';
const COMMENTS_ACTOR = 'apify~facebook-comments-scraper';
/** Spending caps per run in USD, about 3x what a run cost in tests (0.006 and 0.0135). */
const POSTS_MAX_CHARGE = 0.02;
const COMMENTS_MAX_CHARGE = 0.05;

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

/** Facebook links go to the Facebook scrapers and Instagram links to the Instagram one. */
export function createApifySource(env: ApifyEnv, fetcher: typeof fetch = fetch): PostSource {
  const run = createActorRunner(env, fetcher);

  async function getInstagramItem(url: string): Promise<unknown> {
    const [item] = await run(INSTAGRAM_ACTOR, INSTAGRAM_MAX_CHARGE, {
      directUrls: [url],
      resultsType: 'posts',
      resultsLimit: 1,
    });
    if (item === undefined || isErrorItem(item))
      throw new SourceError('not_found', 'No post returned');
    return item;
  }

  return {
    name: 'apify',
    async getPost(url) {
      if (isInstagramUrl(url)) return mapInstagramPost(await getInstagramItem(url));
      requireFacebook(url);
      const items = await run(POSTS_ACTOR, POSTS_MAX_CHARGE, {
        startUrls: [{ url }],
        resultsLimit: 1,
      });
      if (items.length === 0) throw new SourceError('not_found', 'No post returned');
      return mapPost(items[0]);
    },
    async getComments(url, limit) {
      if (isInstagramUrl(url)) return mapInstagramComments(await getInstagramItem(url), limit);
      requireFacebook(url);
      const items = await run(COMMENTS_ACTOR, COMMENTS_MAX_CHARGE, {
        startUrls: [{ url }],
        resultsLimit: limit,
      });
      return mapComments(items, limit);
    },
  };
}

function requireFacebook(url: string) {
  if (!isFacebookUrl(url)) throw new SourceError('unsupported', 'Not a Facebook or Instagram link');
}
