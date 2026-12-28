import { formatSyncCode } from '@apps/shared';
import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import type { GuardBindings } from '../guard/middleware';
import { isRecord } from '../guard/parse';
import { thenCloseRevoked } from '../sync/closing';
import type { SpaceRooms } from '../sync/connections';
import type { Database } from '../sync/database';
import { syncGuard, type SyncLimitBindings } from '../sync/guard';
import { isToken, tokenFromHeader } from '../sync/secrets';
import type { GrantProof } from './grants';
import { googleConfig, type GoogleBindings } from './sign-in';
import { createWithGoogle, enterWithGoogle, linkGoogle, unlinkGoogle } from './spaces';

interface Bindings extends GuardBindings, SyncLimitBindings, GoogleBindings {
  readonly DB: Database;
  readonly SYNC_SPACE: SpaceRooms;
}

/** Without the owner's setup, there is nothing here. */
const whenOn = createMiddleware<{ Bindings: Bindings }>((c, next) =>
  googleConfig(c.env) ? next() : Promise.resolve(c.notFound()),
);

const STATUS = {
  invalid_grant: 400,
  invalid_token: 401,
  account_without_space: 404,
  account_has_space: 409,
  space_has_account: 409,
  already_here: 409,
} as const;

const refuse = (c: Context, error: keyof typeof STATUS) => c.json({ error }, STATUS[error]);

/** Reads the grant from the body. It runs before the guard, so a broken one doesn't use up an attempt. */
const readProof = createMiddleware<{ Variables: { proof: GrantProof } }>(async (c, next) => {
  const body: unknown = await c.req.json().catch(() => undefined);
  const { grant, verifier } = isRecord(body) ? body : {};
  const areTexts = typeof grant === 'string' && typeof verifier === 'string';
  if (!areTexts || !isToken(grant) || !isToken(verifier)) return refuse(c, 'invalid_grant');
  c.set('proof', { grant, verifier });
  return next();
});

/**
 * Sync spaces with a Google account (decision 0024), under /sync/google. The first three take
 * `{ grant, verifier }`: what the app got after signing in, and the token whose hash was the challenge.
 * The grant is spent only if the answer is good, so after a 404 or 409 the app may ask the person and
 * go on with the same one.
 * - POST /enter: joins the account's space, replies `{ token }`. A device that comes from another space
 *   sends its token there in `Authorization`, which stays good. 404 `account_without_space`: never
 *   creates one unasked. 409 `already_here`: that token is of this same space.
 * - POST /create: a space for an account without one, replies `{ code, token }`. 409 `account_has_space`.
 * - POST /link: gives the account to the device's space. 409 `account_has_space`: it has another one,
 *   which the device may enter. 409 `space_has_account`: the space has another account.
 * - DELETE /link: takes the account away from the device's space. Its devices stay.
 * The last two need `Authorization: Bearer <token>`. They have no limit nor bot check, like the other
 * routes with a token: linking spends a grant, and those have a limit. All reply 404 without the
 * owner's setup.
 */
export function createGoogleSpaceRoutes(fetcher: typeof fetch = fetch) {
  const routes = new Hono<{ Bindings: Bindings }>();
  routes.use(whenOn);

  routes.post('/enter', readProof, syncGuard('join', fetcher), async (c) => {
    const leaving = tokenFromHeader(c.req.header('Authorization'));
    const { proof, deviceId } = c.var;
    // A device that comes back gets a new token, and its old one stops working.
    const entered = await thenCloseRevoked(c, enterWithGoogle(c.env.DB, proof, deviceId, leaving));
    return 'error' in entered ? refuse(c, entered.error) : c.json({ token: entered.token }, 201);
  });

  routes.post('/create', readProof, syncGuard('create', fetcher), async (c) => {
    const created = await createWithGoogle(c.env.DB, c.var.proof, c.var.deviceId);
    if ('error' in created) return refuse(c, created.error);
    return c.json({ code: formatSyncCode(created.code), token: created.token }, 201);
  });

  routes.post('/link', readProof, async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    if (!token) return refuse(c, 'invalid_token');
    const linked = await linkGoogle(c.env.DB, c.var.proof, token);
    return 'error' in linked ? refuse(c, linked.error) : c.body(null, 204);
  });

  routes.delete('/link', async (c) => {
    const token = tokenFromHeader(c.req.header('Authorization'));
    const isDone = token !== undefined && (await unlinkGoogle(c.env.DB, token));
    return isDone ? c.body(null, 204) : refuse(c, 'invalid_token');
  });

  return routes;
}
