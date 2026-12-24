import { Hono } from 'hono';
import { createMiddleware } from 'hono/factory';
import { DEVICE_ID_HEADER, isDeviceId, TURNSTILE_HEADER } from '../guard/middleware';
import { verifyTurnstile } from '../guard/turnstile';
import { withinLimits, type SyncAction } from './limits';
import {
  formatSyncCode,
  generateDeviceToken,
  generatePlainSyncCode,
  normalizeSyncCode,
  sha256Hex,
} from './secrets';
import {
  createSpaceConnections,
  roomOf,
  TOKEN_HASH_HEADER,
  type SpaceConnections,
  type SpaceNamespace,
} from './connections';
import { generateTicket, isTicket, ticketExpiry } from './tickets';
import { createD1SyncStore, type D1Like, type SyncStore } from './store';

export interface SyncBindings {
  readonly SYNC_DB: D1Like;
  readonly TURNSTILE_SECRET: string;
  readonly SYNC_SPACE: SpaceNamespace;
}

export interface SyncRouteDeps {
  readonly fetcher?: typeof fetch;
  readonly getStore?: (env: SyncBindings) => SyncStore;
  readonly getConnections?: (env: SyncBindings) => SpaceConnections;
  readonly now?: () => number;
}

interface Access {
  readonly spaceId: string;
  readonly tokenHash: string;
}

type Env = {
  Bindings: SyncBindings;
  Variables: { store: SyncStore; deviceId: string; access: Access };
};

/** Reads `{ code }`: the plain form of a code that could be valid, or null. */
export function parseJoinBody(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('code' in body)) return null;
  return typeof body.code === 'string' ? normalizeSyncCode(body.code) : null;
}

/** The token from `Authorization: Bearer <token>`, or undefined. */
export function readBearer(header: string | undefined): string | undefined {
  return /^Bearer (\S+)$/.exec(header ?? '')?.[1];
}

/**
 * Sync routes (docs/decisions/0024). Create and join need a device ID, a passing bot check and
 * stay within the rate limits. The other routes need a device token that is not revoked.
 * Replies: 400 bad request, 401 bad or revoked token, 403 bot check failed, 404 unknown code, 429 limits.
 */
export function createSyncRoutes({
  fetcher,
  getStore = (env) => createD1SyncStore(env.SYNC_DB),
  getConnections = (env) => createSpaceConnections(env.SYNC_SPACE),
  now = Date.now,
}: SyncRouteDeps = {}) {
  const routes = new Hono<Env>();

  routes.use('*', async (c, next) => {
    c.set('store', getStore(c.env));
    await next();
  });

  const botChecked = (action: SyncAction) =>
    createMiddleware<Env>(async (c, next) => {
      const deviceId = c.req.header(DEVICE_ID_HEADER);
      if (!isDeviceId(deviceId)) return c.json({ error: 'invalid_device_id' }, 400);
      const token = c.req.header(TURNSTILE_HEADER);
      const ip = c.req.header('CF-Connecting-IP');
      if (!token || !(await verifyTurnstile(token, c.env.TURNSTILE_SECRET, ip, fetcher))) {
        return c.json({ error: 'bot_check_failed' }, 403);
      }
      if (!(await withinLimits(c.var.store, action, deviceId, ip, now()))) {
        return c.json({ error: 'rate_limited' }, 429);
      }
      c.set('deviceId', deviceId);
      await next();
    });

  // Checks the device token and hands the route its space and the token's hash.
  const authed = createMiddleware<Env>(async (c, next) => {
    const token = readBearer(c.req.header('Authorization'));
    const tokenHash = token ? await sha256Hex(token) : undefined;
    const found = tokenHash ? await c.var.store.findSpaceByTokenHash(tokenHash) : undefined;
    if (!tokenHash || !found) return c.json({ error: 'invalid_token' }, 401);
    c.set('access', { spaceId: found.spaceId, tokenHash });
    await next();
  });

  // Create a space: replies with the code (shown once by the app) and this device's token.
  routes.post('/spaces', botChecked('create'), async (c) => {
    const spaceId = crypto.randomUUID();
    const plain = generatePlainSyncCode();
    const token = generateDeviceToken();
    await c.var.store.createSpace({
      spaceId,
      deviceId: c.var.deviceId,
      tokenHash: await sha256Hex(token),
      codeHash: await sha256Hex(plain),
    });
    return c.json({ code: formatSyncCode(plain), token }, 201);
  });

  // Join a space with its code.
  routes.post('/join', botChecked('join'), async (c) => {
    const plain = parseJoinBody(await c.req.json().catch(() => null));
    if (plain === null) return c.json({ error: 'invalid_request' }, 400);
    const spaceId = await c.var.store.findSpaceByCodeHash(await sha256Hex(plain));
    if (!spaceId) return c.json({ error: 'invalid_code' }, 404);
    const token = generateDeviceToken();
    await c.var.store.addDevice({
      spaceId,
      deviceId: c.var.deviceId,
      tokenHash: await sha256Hex(token),
    });
    return c.json({ token }, 201);
  });

  // Replace the code: the old one stops working and every other device is disconnected.
  routes.post('/code/replace', authed, async (c) => {
    const { spaceId, tokenHash } = c.var.access;
    const plain = generatePlainSyncCode();
    await c.var.store.replaceCode(spaceId, await sha256Hex(plain), tokenHash);
    await getConnections(c.env).closeOthers(spaceId, tokenHash);
    return c.json({ code: formatSyncCode(plain) });
  });

  // Disconnect this device; its local data stays on the device.
  routes.post('/disconnect', authed, async (c) => {
    const { spaceId, tokenHash } = c.var.access;
    await c.var.store.revokeDevice(tokenHash);
    await getConnections(c.env).closeDevice(spaceId, tokenHash);
    return c.body(null, 204);
  });

  // A device that is allowed in asks for a ticket, then opens the WebSocket with it.
  routes.post('/ticket', authed, async (c) => {
    const { spaceId, tokenHash } = c.var.access;
    const ticket = generateTicket();
    await c.var.store.createTicket(
      { ticketHash: await sha256Hex(ticket), spaceId, tokenHash, expiresAt: ticketExpiry(now()) },
      now(),
    );
    return c.json({ ticket }, 201);
  });

  // Opens the sync WebSocket. The room is the ticket's own space; nothing in the request picks it.
  routes.get('/ws', async (c) => {
    if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
      return c.json({ error: 'upgrade_required' }, 426);
    }
    const ticket = c.req.query('ticket');
    if (!isTicket(ticket)) return c.json({ error: 'invalid_ticket' }, 401);
    const owner = await c.var.store.consumeTicket(await sha256Hex(ticket), now());
    // The device may have been revoked after it got the ticket.
    const access = owner ? await c.var.store.findSpaceByTokenHash(owner.tokenHash) : undefined;
    if (!owner || access?.spaceId !== owner.spaceId)
      return c.json({ error: 'invalid_ticket' }, 401);
    const headers = new Headers(c.req.raw.headers);
    headers.set(TOKEN_HASH_HEADER, owner.tokenHash);
    const forwarded = new Request(`https://sync/${owner.spaceId}`, { headers });
    return roomOf(c.env.SYNC_SPACE, owner.spaceId).fetch(forwarded);
  });

  return routes;
}
