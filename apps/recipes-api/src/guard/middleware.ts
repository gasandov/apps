import { createMiddleware } from 'hono/factory';
import { parseLimit, type AiFeature } from './limits';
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
    const deviceId = c.req.header(DEVICE_ID_HEADER);
    if (!deviceId || !UUID.test(deviceId)) {
      return c.json({ error: 'invalid_device_id' }, 400);
    }

    const token = c.req.header(TURNSTILE_HEADER);
    const ip = c.req.header('CF-Connecting-IP');
    if (!token || !(await verifyTurnstile(token, c.env.TURNSTILE_SECRET, ip, fetcher))) {
      return c.json({ error: 'bot_check_failed' }, 403);
    }

    // Checks that do not use up the limit (e.g. transcription only) stop after the bot check.
    if (!count) return next();

    const limit = parseLimit(
      feature === 'chef' ? c.env.CHEF_DAILY_LIMIT : c.env.IMPORT_DAILY_LIMIT,
      feature,
    );
    const counter = c.env.DEVICE_COUNTER.get(c.env.DEVICE_COUNTER.idFromName(deviceId));
    const res = await counter.fetch(
      new Request('https://counter/consume', {
        method: 'POST',
        body: JSON.stringify({ feature, limit }),
      }),
    );
    const reply = parseConsumeReply(await res.json());
    if (!reply) return c.json({ error: 'counter_unavailable' }, 503);
    const { allowed, remaining } = reply;
    if (!allowed) {
      return c.json({ error: 'daily_limit', remaining: 0 }, 429);
    }
    c.header('X-Remaining', String(remaining));
    await next();
  });
}
