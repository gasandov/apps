import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { limitFromText } from '../guard/limits';
import { countAll, type GuardBindings } from '../guard/middleware';
import type { Database } from '../sync/database';
import { ipCounterName } from '../sync/guard';
import { isToken } from '../sync/secrets';
import { createGrant } from './grants';
import { lostPage } from './page';
import {
  CALLBACK_PATH,
  googleConfig,
  loadGoogleSignIn,
  type Destination,
  type GoogleBindings,
  type GoogleConfig,
} from './sign-in';

interface Env {
  readonly Bindings: GuardBindings &
    GoogleBindings & { readonly DB: Database; readonly GOOGLE_START_IP_LIMIT?: string };
  readonly Variables: { google: GoogleConfig };
}

/** What the app gets, after `#`, which browsers never send to a server. */
type Outcome =
  { readonly grant: string } | { readonly error: 'cancelled' | 'failed' | 'daily_limit' };

/** The only two addresses that a sign-in can end at: nothing in a request can name another. */
function addressOf(to: Destination, { siteOrigin }: GoogleConfig, outcome: Outcome): string {
  const place = to === 'web' ? `${siteOrigin}/settings` : 'recipes://google';
  return 'grant' in outcome
    ? `${place}#google=${outcome.grant}`
    : `${place}#google-error=${outcome.error}`;
}

/** Keeps the address of these pages, which has secrets, out of caches and of other sites. */
const PAGE_HEADERS = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/** Only a fixed text is logged: an error may quote a code, a state or an address. */
function noteFailure(step: string): void {
  console.error(`Google sign-in failed: ${step}`);
}

/**
 * Signing in with Google (decisions 0005 and 0024). The browser goes through these, not `fetch`:
 * - GET /auth/start?to=web|app&challenge=…: goes to Google. The challenge is the SHA-256, as hex, of a
 *   token that the app makes for this once and keeps.
 * - GET /auth/callback/google: Google's answer. Goes back to the app with `#google=<grant>`, or with
 *   `#google-error=cancelled|failed|daily_limit`.
 *
 * The grant is good for nothing without the token: neither to who sees the address, nor for someone
 * who is sent the link of another person's sign-in. Without the owner's setup, both reply 404.
 */
export function createGoogleRoutes() {
  const routes = new Hono<Env>();

  const goBack = (c: Context<Env>, to: Destination, outcome: Outcome) =>
    c.redirect(addressOf(to, c.var.google, outcome));
  const showLost = (c: Context<Env>) => c.html(lostPage(c.var.google.siteOrigin), 400);

  routes.use(
    createMiddleware<Env>(async (c, next) => {
      const config = googleConfig(c.env);
      if (!config) return c.notFound();
      c.set('google', config);
      Object.entries(PAGE_HEADERS).forEach(([name, value]) => c.header(name, value));
      return next();
    }),
  );

  routes.get('/start', async (c) => {
    const { to, challenge } = c.req.query();
    if ((to !== 'web' && to !== 'app') || !isToken(challenge)) return showLost(c);

    const name = ipCounterName(c.req.header('CF-Connecting-IP'));
    const limit = limitFromText(c.env.GOOGLE_START_IP_LIMIT, 50);
    const answer = await countAll(c.env.DEVICE_COUNTER, 'google_start', [
      { name, limit, peek: true },
      { name, limit, peek: false },
    ]).catch(() => 'counter_unavailable' as const);
    if (answer === 'daily_limit') return goBack(c, to, { error: answer });
    if (answer === 'counter_unavailable') {
      noteFailure('counter');
      return goBack(c, to, { error: 'failed' });
    }

    try {
      const google = await loadGoogleSignIn(c.var.google);
      const { location, cookie } = await google.start({ to, challenge });
      c.header('Set-Cookie', cookie);
      return c.redirect(location);
    } catch {
      noteFailure('start');
      return goBack(c, to, { error: 'failed' });
    }
  });

  routes.get(CALLBACK_PATH.replace('/auth', ''), async (c) => {
    const result = await loadGoogleSignIn(c.var.google)
      .then((google) => google.finish(c.req.raw))
      .catch(() => ({ error: 'failed', to: undefined, cookies: [] }) as const);
    result.cookies.forEach((cookie) => c.header('Set-Cookie', cookie, { append: true }));
    if ('error' in result) {
      if (result.error === 'failed') noteFailure('callback');
      return result.to ? goBack(c, result.to, result) : showLost(c);
    }
    const { sub, request } = result;
    const grant = await createGrant(c.env.DB, sub, request).catch(() => undefined);
    if (grant === undefined) noteFailure('grant');
    return goBack(c, request.to, grant === undefined ? { error: 'failed' } : { grant });
  });

  return routes;
}
