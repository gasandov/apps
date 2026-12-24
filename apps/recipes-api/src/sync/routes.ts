import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { GuardBindings } from '../guard/middleware';
import { isRecord } from '../guard/parse';
import { closeRevoked, enterRoom, type SpaceRooms } from './connections';
import type { Database } from './database';
import { syncGuard, type SyncLimitBindings } from './guard';
import { formatCode, parseCode, tokenFromHeader } from './secrets';
import { createSpace, disconnectDevice, joinSpace, replaceCode } from './spaces';
import { issueTicket, redeemTicket } from './tickets';

export interface SyncBindings extends GuardBindings, SyncLimitBindings {
  readonly DB: Database;
  readonly SYNC_SPACE: SpaceRooms;
}

/**
 * Waits for a change that may remove devices, then closes their open connections. `waitUntil`
 * lets it finish if the caller hangs up halfway, which would leave a removed device connected.
 */
function thenCloseRevoked<T extends { spaceId: string }>(
  { env, executionCtx }: Pick<Context<{ Bindings: SyncBindings }>, 'env' | 'executionCtx'>,
  change: Promise<T | undefined>,
): Promise<T | undefined> {
  const work = change.then(async (result) => {
    if (result) await closeRevoked(env.SYNC_SPACE, result.spaceId);
    return result;
  });
  executionCtx.waitUntil(work);
  return work;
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
 * - POST /sync/ticket: replies `{ ticket }`, good for one connection within 30 seconds.
 * - GET /sync/ws?ticket=…: opens the sync WebSocket.
 * All but the first two and the last need `Authorization: Bearer <token>`.
 */
export function createSyncRoutes(fetcher: typeof fetch = fetch) {
  const routes = new Hono<{ Bindings: SyncBindings }>();

  routes.post('/spaces', syncGuard('create', fetcher), async (c) => {
    const { code, token } = await createSpace(c.env.DB, c.var.deviceId);
    return c.json({ code: formatCode(code), token }, 201);
  });

  routes.post('/devices', readCode, syncGuard('join', fetcher), async (c) => {
    const joined = await thenCloseRevoked(c, joinSpace(c.env.DB, c.var.code, c.var.deviceId));
    return joined ? c.json({ token: joined.token }, 201) : c.json({ error: 'code_not_found' }, 404);
  });

  routes.post('/code', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const replaced = token && (await thenCloseRevoked(c, replaceCode(c.env.DB, token)));
    return replaced
      ? c.json({ code: formatCode(replaced.code) })
      : c.json({ error: 'invalid_token' }, 401);
  });

  routes.delete('/device', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const removed = token && (await thenCloseRevoked(c, disconnectDevice(c.env.DB, token)));
    return removed ? c.body(null, 204) : c.json({ error: 'invalid_token' }, 401);
  });

  // Browsers can't send headers with a WebSocket and a URL may end up in logs, so the device token
  // is exchanged for a ticket first.
  routes.post('/ticket', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const ticket = token && (await issueTicket(c.env.DB, token));
    return ticket ? c.json({ ticket }, 201) : c.json({ error: 'invalid_token' }, 401);
  });

  // The ticket alone decides the room: nothing else in the request is looked at.
  routes.get('/ws', async (c) => {
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ error: 'upgrade_required' }, 426);
    }
    const owner = await redeemTicket(c.env.DB, c.req.query('ticket'));
    if (!owner) return c.json({ error: 'invalid_ticket' }, 401);
    return enterRoom(c.env.SYNC_SPACE, owner, c.req.raw);
  });

  return routes;
}
