import { createMiddleware } from 'hono/factory';
import { parseLimit, type AiFeature, type CountedFeature } from './limits';
import { parseConsumeReply } from './parse';
import { verifyTurnstile } from './turnstile';

export interface CounterStub {
  fetch(request: Request): Promise<Response>;
}

export interface GuardBindings {
  readonly DEVICE_COUNTER: {
    idFromName(name: string): unknown;
    get(id: unknown): CounterStub;
  };
  readonly TURNSTILE_SECRET: string;
  readonly CHEF_DAILY_LIMIT?: string;
  readonly IMPORT_DAILY_LIMIT?: string;
}

export const DEVICE_ID_HEADER = 'X-Device-Id';
export const TURNSTILE_HEADER = 'X-Turnstile-Token';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a well-formed device ID (a UUID). */
export function isDeviceId(value: string | undefined): value is string {
  return value !== undefined && UUID.test(value);
}

interface HeaderReader {
  header(name: string): string | undefined;
}

type CallerCheck =
  | { readonly deviceId: string; readonly ip?: string }
  | { readonly error: 'invalid_device_id'; readonly status: 400 }
  | { readonly error: 'bot_check_failed'; readonly status: 403 };

/** Checks the device ID and the Turnstile token of a request open to guests. */
export async function checkCaller(
  req: HeaderReader,
  turnstileSecret: string,
  fetcher: typeof fetch,
): Promise<CallerCheck> {
  const deviceId = req.header(DEVICE_ID_HEADER);
  if (!isDeviceId(deviceId)) return { error: 'invalid_device_id', status: 400 };

  const token = req.header(TURNSTILE_HEADER);
  const ip = req.header('CF-Connecting-IP');
  if (!token || !(await verifyTurnstile(token, turnstileSecret, ip, fetcher))) {
    return { error: 'bot_check_failed', status: 403 };
  }
  return { deviceId, ip };
}

/**
 * Counts one use of a feature on the named daily counter. Undefined if the counter fails.
 * With `peek: true` it only reads what is left: `allowed` is then always true, so check `remaining`.
 */
export async function consumeDaily(
  counters: GuardBindings['DEVICE_COUNTER'],
  name: string,
  feature: CountedFeature,
  limit: number,
  { peek = false }: Readonly<{ peek?: boolean }> = {},
) {
  const res = await counters.get(counters.idFromName(name)).fetch(
    new Request('https://counter/consume', {
      method: 'POST',
      body: JSON.stringify({ feature, limit, peek }),
    }),
  );
  return parseConsumeReply(await res.json().catch(() => undefined));
}

/** Why a request may not go on, or `allowed`. */
export type CountAnswer = 'allowed' | 'counter_unavailable' | 'daily_limit';

/**
 * Goes through daily counters in order and stops at the first that says no. One with `peek` is only
 * read: do it before counting on it, as a refused count writes a row too.
 */
export async function countAll(
  counters: GuardBindings['DEVICE_COUNTER'],
  feature: CountedFeature,
  steps: readonly Readonly<{ name: string; limit: number; peek: boolean }>[],
): Promise<CountAnswer> {
  for (const { name, limit, peek } of steps) {
    const reply = await consumeDaily(counters, name, feature, limit, { peek }).catch(
      () => undefined,
    );
    if (!reply) return 'counter_unavailable';
    if (!reply.allowed || (peek && reply.remaining === 0)) return 'daily_limit';
  }
  return 'allowed';
}

/**
 * Guard for every AI route: valid device ID, passing Turnstile check, then the per-device daily limit.
 * Replies 400 (bad ID), 403 (bot check failed) or 429 (limit reached); the app shows the Spanish text.
 * With `count: false` the device is still checked, but the call is not counted against the limit.
 */
export function guestGuard(
  feature: AiFeature,
  fetcher: typeof fetch = fetch,
  { count = true }: Readonly<{ count?: boolean }> = {},
) {
  return createMiddleware<{ Bindings: GuardBindings }>(async (c, next) => {
    const caller = await checkCaller(c.req, c.env.TURNSTILE_SECRET, fetcher);
    if ('error' in caller) return c.json({ error: caller.error }, caller.status);

    // Checks that do not use up the limit (e.g. transcription only) stop after the bot check.
    if (!count) return next();

    const limit = parseLimit(
      feature === 'chef' ? c.env.CHEF_DAILY_LIMIT : c.env.IMPORT_DAILY_LIMIT,
      feature,
    );
    const reply = await consumeDaily(c.env.DEVICE_COUNTER, caller.deviceId, feature, limit);
    if (!reply) return c.json({ error: 'counter_unavailable' }, 503);
    const { allowed, remaining } = reply;
    if (!allowed) {
      return c.json({ error: 'daily_limit', remaining: 0 }, 429);
    }
    c.header('X-Remaining', String(remaining));
    await next();
  });
}
