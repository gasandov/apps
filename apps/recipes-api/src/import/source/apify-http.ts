import { SourceError } from './types';

const API = 'https://api.apify.com/v2/acts';
const TIMEOUT_MS = 30_000;

export interface ApifyEnv {
  /** Worker secret; never commit it. */
  readonly APIFY_API_TOKEN?: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Follows `keys` through nested objects; undefined when any step is missing. */
export function dig(value: unknown, ...keys: string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Runs one Apify actor and returns its dataset items. Throws SourceError('unavailable'). */
export type ActorRunner = (actor: string, maxCharge: number, input: object) => Promise<unknown[]>;

export function createActorRunner(env: ApifyEnv, fetcher: typeof fetch): ActorRunner {
  return async (actor, maxCharge, input) => {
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
  };
}
