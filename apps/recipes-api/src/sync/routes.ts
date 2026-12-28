import { formatSyncCode, parseSyncCode } from '@apps/shared';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { googleConfig, type GoogleBindings } from '../google/sign-in';
import type { GuardBindings } from '../guard/middleware';
import { isRecord } from '../guard/parse';
import { closeRevoked, deleteSpace, enterRoom, type SpaceRooms } from './connections';
import type { Database } from './database';
import { syncGuard, type SyncLimitBindings } from './guard';
import { tokenFromHeader } from './secrets';
import { createSpace, disconnectDevice, joinSpace, replaceCode, spaceOf } from './spaces';
import { issueTicket, redeemTicket } from './tickets';
import { within } from './time-limit';

export interface SyncBindings extends GuardBindings, SyncLimitBindings, GoogleBindings {
  readonly DB: Database;
  readonly SYNC_SPACE: SpaceRooms;
}

/** How long a reply waits for connections to close. */
const CLOSING_MS = 2_000;

/**
 * Waits for a change that may remove devices, then closes their open connections. The caller waits
 * only a moment for that: the change is done, and the reply may hold a code that is shown once.
 * `waitUntil` lets it finish after the reply, or if the caller hangs up halfway.
 */
async function thenCloseRevoked<T extends { spaceId: string }>(
  { env, executionCtx }: Pick<Context<{ Bindings: SyncBindings }>, 'env' | 'executionCtx'>,
  change: Promise<T | undefined>,
): Promise<T | undefined> {
  const closing = change.then(async (result) => {
    if (result) await closeRevoked(env.SYNC_SPACE, result.spaceId);
  });
  executionCtx.waitUntil(closing);
  const result = await change;
  await within(CLOSING_MS, closing).catch(() => console.warn('Still closing revoked connections'));
  return result;
}

/** The code in the body, if there is a well-formed one. Never fails. */
async function codeInBody({ req }: Context): Promise<string | undefined> {
  const body: unknown = await req.json().catch(() => undefined);
  return isRecord(body) && typeof body.code === 'string' ? parseSyncCode(body.code) : undefined;
}

/** Reads the code from the body. It runs before the guard, so a typo doesn't use up an attempt. */
const readCode = createMiddleware<{ Variables: { code: string } }>(async (c, next) => {
  const code = await codeInBody(c);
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
 * - DELETE /sync/space: deletes the device's space with everything in it, for all its devices. After a
 *   503 `not_finished`, the room may still do it by itself; asking again does no harm.
 * - POST /sync/ticket `{ code? }`: replies `{ ticket, serverTime, spaceCreatedAt, codeIsCurrent? }`. The
 *   ticket is good for one connection within 30 seconds. `codeIsCurrent` comes only if a well-formed
 *   code was sent.
 * - GET /sync/ws?ticket=…: opens the sync WebSocket.
 * - GET /sync/ways: replies `{ google }`, whether Google can be used to get into a space.
 * All but the first two and the last two need `Authorization: Bearer <token>`.
 */
export function createSyncRoutes(fetcher: typeof fetch = fetch) {
  const routes = new Hono<{ Bindings: SyncBindings }>();

  routes.post('/spaces', syncGuard('create', fetcher), async (c) => {
    const { code, token } = await createSpace(c.env.DB, c.var.deviceId);
    return c.json({ code: formatSyncCode(code), token }, 201);
  });

  routes.post('/devices', readCode, syncGuard('join', fetcher), async (c) => {
    const joined = await thenCloseRevoked(c, joinSpace(c.env.DB, c.var.code, c.var.deviceId));
    return joined ? c.json({ token: joined.token }, 201) : c.json({ error: 'code_not_found' }, 404);
  });

  routes.post('/code', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const replaced = token && (await thenCloseRevoked(c, replaceCode(c.env.DB, token)));
    return replaced
      ? c.json({ code: formatSyncCode(replaced.code) })
      : c.json({ error: 'invalid_token' }, 401);
  });

  routes.delete('/device', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const removed = token && (await thenCloseRevoked(c, disconnectDevice(c.env.DB, token)));
    return removed ? c.body(null, 204) : c.json({ error: 'invalid_token' }, 401);
  });

  // Needs no limit of its own: it works once per space, and creating them has a limit.
  routes.delete('/space', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const spaceId = token && (await spaceOf(c.env.DB, token));
    if (!spaceId) return c.json({ error: 'invalid_token' }, 401);
    const deleting = deleteSpace(c.env.SYNC_SPACE, spaceId).then(
      () => true,
      (error: unknown) => {
        console.error('Could not delete a space', error);
        return false;
      },
    );
    c.executionCtx.waitUntil(deleting); // Also if the caller hangs up.
    return (await deleting) ? c.body(null, 204) : c.json({ error: 'not_finished' }, 503);
  });

  // Browsers can't send headers with a WebSocket and a URL may end up in logs, so the device token
  // is exchanged for a ticket first.
  routes.post('/ticket', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const issued = token
      ? await issueTicket(c.env.DB, token, await codeInBody(c))
      : ({ error: 'invalid_token' } as const);
    if ('ticket' in issued) return c.json(issued, 201);
    return c.json(issued, issued.error === 'daily_limit' ? 429 : 401);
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

  // Asked before showing the button, by an app that may be newer than the owner's setup of Google.
  routes.get('/ways', (c) => c.json({ google: googleConfig(c.env) !== undefined }));

  return routes;
}
