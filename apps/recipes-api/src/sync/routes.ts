import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { GuardBindings } from '../guard/middleware';
import { isRecord } from '../guard/parse';
import type { Database } from './database';
import { syncGuard, type SyncLimitBindings } from './guard';
import { formatCode, parseCode, tokenFromHeader } from './secrets';
import { createSpace, disconnectDevice, joinSpace, replaceCode } from './spaces';

export interface SyncBindings extends GuardBindings, SyncLimitBindings {
  readonly DB: Database;
}

/** Reads the code from the body. It runs before the guard, so a typo doesn't use up an attempt. */
const readCode = createMiddleware<{ Variables: { code: string } }>(async (c, next) => {
  const body: unknown = await c.req.json().catch(() => undefined);
  const code = isRecord(body) && typeof body.code === 'string' ? parseCode(body.code) : undefined;
  if (!code) return c.json({ error: 'invalid_code' }, 400);
  c.set('code', code);
  return next();
});

/**
 * Sync spaces and codes (decision 0024).
 * - POST /sync/spaces: new space, replies `{ code, token }`.
 * - POST /sync/devices `{ code }`: joins a space, replies `{ token }`.
 * - POST /sync/code: new code, disconnects the other devices, replies `{ code }`.
 * - DELETE /sync/device: disconnects this device.
 * The last two need `Authorization: Bearer <token>`.
 */
export function createSyncRoutes(fetcher: typeof fetch = fetch) {
  const routes = new Hono<{ Bindings: SyncBindings }>();

  routes.post('/spaces', syncGuard('create', fetcher), async (c) => {
    const { code, token } = await createSpace(c.env.DB, c.var.deviceId);
    return c.json({ code: formatCode(code), token }, 201);
  });

  routes.post('/devices', readCode, syncGuard('join', fetcher), async (c) => {
    const token = await joinSpace(c.env.DB, c.var.code, c.var.deviceId);
    return token ? c.json({ token }, 201) : c.json({ error: 'code_not_found' }, 404);
  });

  routes.post('/code', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const code = token && (await replaceCode(c.env.DB, token));
    return code ? c.json({ code: formatCode(code) }) : c.json({ error: 'invalid_token' }, 401);
  });

  routes.delete('/device', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const removed = token !== undefined && (await disconnectDevice(c.env.DB, token));
    return removed ? c.body(null, 204) : c.json({ error: 'invalid_token' }, 401);
  });

  return routes;
}
