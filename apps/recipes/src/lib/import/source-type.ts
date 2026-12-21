import type { SourceType } from '@/store/recipes';

const HOSTS: readonly (readonly [SourceType, RegExp])[] = [
  ['instagram', /(^|\.)instagram\.com$|(^|\.)instagr\.am$/],
  ['facebook', /(^|\.)facebook\.com$|(^|\.)fb\.com$|(^|\.)fb\.watch$/],
];

/** The network a post link belongs to; "manual" when there is no link or it is another site. */
export function sourceTypeFromUrl(url: string): SourceType {
  try {
    const { hostname } = new URL(url);
    return HOSTS.find(([, pattern]) => pattern.test(hostname))?.[0] ?? 'manual';
  } catch {
    return 'manual';
  }
}
