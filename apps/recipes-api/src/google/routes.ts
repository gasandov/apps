import { Hono, type Context } from 'hono';
import { createMiddleware } from 'hono/factory';
import { limitFromText } from '../guard/limits';
import { countAll, type GuardBindings } from '../guard/middleware';
import type { Database } from '../sync/database';
import { ipCounterName } from '../sync/guard';
import { isToken } from '../sync/secrets';
import { within } from '../sync/time-limit';
import { createGrant } from './grants';
import { lostPage } from './page';
import {
  CALLBACK_PATH,
  googleConfig,
  loadGoogleSignIn,
  type Destination,
  type GoogleBindings,
  type GoogleConfig,
  type GoogleSignIn,
} from './sign-in';

interface Env {
  readonly Bindings: GuardBindings &
    GoogleBindings & { readonly DB: Database; readonly GOOGLE_START_IP_LIMIT?: string };
  readonly Variables: { google: GoogleConfig };
}

/** How long a person waits for the library, which is nearly always there already. */
const LOADING_MS = 5_000;

const ready = (config: GoogleConfig): Promise<GoogleSignIn> =>
  within(LOADING_MS, loadGoogleSignIn(config));

/** What the app gets, after `#`, which browsers never send to a server. */
type Outcome =
  { readonly grant: string } | { readonly error: 'cancelled' | 'failed' | 'daily_limit' };

/** The only address that a sign-in can end at, for each destination: no request can name another. */
const PLACES: Readonly<Record<Destination, string>> = { web: '/settings' };

function addressOf(to: Destination, { siteOrigin }: GoogleConfig, outcome: Outcome): string {
  const answer = 'grant' in outcome ? `google=${outcome.grant}` : `google-error=${outcome.error}`;
  return `${siteOrigin}${PLACES[to]}#${answer}`;
}

/**
 * Whether the browser says that a person is going to this address. Other sites can make it ask for
 * one without them, as for a picture or inside a frame, and use up the network's daily starts. Older
 * browsers say nothing.
 */
function isVisit({ req }: Pick<Context, 'req'>): boolean {
  const mode = req.header('Sec-Fetch-Mode') ?? 'navigate';
  const target = req.header('Sec-Fetch-Dest') ?? 'document';
  return req.method === 'GET' && mode === 'navigate' && target === 'document';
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
 * - GET /auth/start?to=web&challenge=…: goes to Google. The challenge is the SHA-256, as hex, of a
 *   token that the app makes for this once and keeps.
 * - GET /auth/callback/google: Google's answer. Goes back to the app with `#google=<grant>`, or with
 *   `#google-error=cancelled|failed|daily_limit`.
 *
 * The grant is good for nothing without the token: not to someone who only sees the address, nor to
 * bring a person into another one's account with a link. It says nothing of which app has the token, so
 * the address must be one that only ours can open. Without the owner's setup, both reply 404.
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
    if (to !== 'web' || !isToken(challenge) || !isVisit(c)) return showLost(c);

    const name = ipCounterName(c.req.header('CF-Connecting-IP'));
    const limit = limitFromText(c.env.GOOGLE_START_IP_LIMIT, 50);
    const answer = await countAll(c.env.DEVICE_COUNTER, 'google_start', [
      { name, limit, peek: true },
      { name, limit, peek: false },
    ]);
    if (answer === 'daily_limit') return goBack(c, to, { error: answer });
    if (answer === 'counter_unavailable') {
      noteFailure('counter');
      return goBack(c, to, { error: 'failed' });
    }

    try {
      const google = await ready(c.var.google);
      const { location, cookie } = await google.start({ to, challenge });
      c.header('Set-Cookie', cookie);
      return c.redirect(location);
    } catch {
      noteFailure('start');
      return goBack(c, to, { error: 'failed' });
    }
  });

  routes.get(CALLBACK_PATH.replace('/auth', ''), async (c) => {
    const result = await ready(c.var.google)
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
