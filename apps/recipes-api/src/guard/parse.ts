import type { CountedFeature } from './limits';

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function isFeature(value: unknown): value is CountedFeature {
  return (
    value === 'chef' ||
    value === 'import' ||
    value === 'sync_create' ||
    value === 'sync_join' ||
    value === 'google_start'
  );
}

export function parseConsumeBody(
  raw: unknown,
): { feature: CountedFeature; limit: number; peek: boolean } | undefined {
  if (!isRecord(raw) || !isFeature(raw.feature) || typeof raw.limit !== 'number') return undefined;
  return { feature: raw.feature, limit: raw.limit, peek: raw.peek === true };
}

export function parseConsumeReply(
  raw: unknown,
): { allowed: boolean; remaining: number } | undefined {
  if (!isRecord(raw) || typeof raw.allowed !== 'boolean' || typeof raw.remaining !== 'number') {
    return undefined;
  }
  return { allowed: raw.allowed, remaining: raw.remaining };
}

export function isSuccessReply(raw: unknown): boolean {
  return isRecord(raw) && raw.success === true;
}
