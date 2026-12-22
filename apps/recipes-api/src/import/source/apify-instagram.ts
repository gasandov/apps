import { dig, text } from './apify-http';
import type { SourcePost } from './types';

export const INSTAGRAM_ACTOR = 'apify~instagram-scraper';
/** Spending cap per run in USD, about 10x what a run cost in tests (0.0027). */
export const INSTAGRAM_MAX_CHARGE = 0.03;

export function isInstagramUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'instagram.com' || host.endsWith('.instagram.com');
  } catch {
    return false;
  }
}

/** Whether the scraper answered with an error item (missing, private or restricted post). */
export function isErrorItem(item: unknown): boolean {
  return text(dig(item, 'error')) !== '';
}

/** Maps one item of the Apify Instagram scraper. Photo and carousel posts have no video link. */
export function mapInstagramPost(item: unknown): SourcePost {
  return { caption: text(dig(item, 'caption')), videoUrl: text(dig(item, 'videoUrl')) || null };
}

/** The post item already carries its first and latest comments, so no second scraper is needed. */
export function mapInstagramComments(item: unknown, limit: number): string[] {
  const latest = dig(item, 'latestComments');
  const texts = Array.isArray(latest) ? latest.map((comment) => text(dig(comment, 'text'))) : [];
  const unique = [text(dig(item, 'firstComment')), ...texts].filter(Boolean);
  return [...new Set(unique)].slice(0, limit);
}
