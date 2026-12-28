import { getOAuthState } from 'better-auth/api';
import { betterAuth } from 'better-auth/minimal';
import { isRecord } from '../guard/parse';
import type { Destination, GoogleConfig, GoogleSignIn, SignInRequest } from './sign-in';

/** Google signs with either. */
const ISSUERS: readonly unknown[] = ['https://accounts.google.com', 'accounts.google.com'];

/** Where the library says that a sign-in ended. Nobody goes there: `finish` reads the address. */
const ENDED_PATH = '/auth/ended/';

const isDestination = (value: unknown): value is Destination => value === 'web';

/** The claims in an ID token, without checking who signed it. None if it can't be read. */
function claimsOf(idToken: string): Record<string, unknown> {
  const [, payload = ''] = idToken.split('.');
  try {
    const claims: unknown = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
    return isRecord(claims) ? claims : {};
  } catch {
    return {}; // Without the error, which quotes the token.
  }
}

/**
 * The account's ID, if the token is for this app and still good. It needs no check of its signature,
 * as it comes straight from Google over HTTPS, in the answer to a request with our secret:
 * https://developers.google.com/identity/openid-connect/openid-connect#obtainuserinfo
 */
function subOf(idToken: string, clientId: string): string | undefined {
  const { iss, aud, exp, sub } = claimsOf(idToken);
  const isGood =
    ISSUERS.includes(iss) && aud === clientId && typeof exp === 'number' && exp * 1000 > Date.now();
  return isGood && typeof sub === 'string' && sub !== '' ? sub : undefined;
}

/**
 * Better Auth without a database, only for what is hard to get right: the state, PKCE, their encrypted
 * cookie and the exchange of Google's code. As soon as it has the ID token we take the `sub` and tell
 * it that there is no such user, so it never makes a user, a session or its cookie, nor links accounts.
 */
export async function createGoogleSignIn(config: GoogleConfig): Promise<GoogleSignIn> {
  /** By state, which is random: what the callbacks that are running now have found. */
  const found = new Map<string, Readonly<{ sub: string; request: SignInRequest }>>();

  const auth = betterAuth({
    baseURL: config.apiOrigin,
    basePath: '/auth',
    secret: config.cookieSecret,
    socialProviders: {
      google: {
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        disableDefaultScope: true,
        // Google wants one more than `openid`. The address is in its answer, and goes no further.
        scope: ['openid', 'email'],
        includeGrantedScopes: false,
        prompt: 'select_account',
        disableSignUp: true,
        async getUserInfo({ idToken = '' }) {
          const sub = subOf(idToken, config.clientId);
          const state = await getOAuthState();
          if (sub !== undefined && state?.oauthState !== undefined && isDestination(state.to)) {
            const request = { to: state.to, challenge: String(state.challenge) };
            found.set(state.oauthState, { sub, request });
          }
          return null;
        },
      },
    },
    account: { storeStateStrategy: 'cookie', accountLinking: { enabled: false } },
    // Its router would log an error that it doesn't know, with what it says. The routes catch it.
    onAPIError: { errorURL: `${config.apiOrigin}${ENDED_PATH}`, throw: true },
    advanced: { cookiePrefix: 'recipes', defaultCookieAttributes: { path: '/auth' } },
    // The routes count by themselves, and this one would only do it in memory.
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    // It writes states and addresses.
    logger: { disabled: true },
  });
  await auth.$context;

  return {
    async start({ to, challenge }) {
      const ended = `${config.apiOrigin}${ENDED_PATH}${to}`;
      const response = await auth.api.signInSocial({
        body: {
          provider: 'google',
          callbackURL: ended,
          errorCallbackURL: ended,
          disableRedirect: true,
          additionalData: { to, challenge },
        },
        asResponse: true,
      });
      const body: unknown = await response.json();
      const cookie = response.headers.get('Set-Cookie');
      if (!isRecord(body) || typeof body.url !== 'string' || !cookie) {
        throw new Error('Better Auth gave no address');
      }
      return { location: body.url, cookie };
    },

    async finish(callback) {
      const { searchParams } = new URL(callback.url);
      const state = searchParams.get('state') ?? '';
      try {
        const response = await auth.handler(callback);
        const cookies = response.headers.getSetCookie();
        const result = found.get(state);
        if (result) return { ...result, cookies };
        // It says where to only if the state was that of the cookie.
        const { pathname } = new URL(response.headers.get('Location') ?? ENDED_PATH, callback.url);
        const to = pathname.replace(ENDED_PATH, '');
        return {
          error: searchParams.get('error') === 'access_denied' ? 'cancelled' : 'failed',
          ...(isDestination(to) && { to }),
          cookies,
        };
      } finally {
        found.delete(state);
      }
    },
  };
}
