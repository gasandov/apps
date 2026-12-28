/**
 * Asking Google who someone is, and nothing else. Only `better-auth.ts` knows how it is done: another
 * way needs another file that makes a `GoogleSignIn`, and the line that loads it here.
 */

/**
 * Where the person goes back to. Not the phone app yet: another app could take its `recipes://`
 * addresses, and with them somebody's grant (S7.3 in docs/specs/recipes-v1.md).
 */
export type Destination = 'web';

/** What must come back with the answer, unchanged and unseen. */
export interface SignInRequest {
  readonly to: Destination;
  /** SHA-256 of a secret that only the device that started knows (see `grants.ts`). */
  readonly challenge: string;
}

export type SignInResult = {
  /** `Set-Cookie` headers that take away what `start` left in the browser. */
  readonly cookies: readonly string[];
} & (
  | { readonly sub: string; readonly request: SignInRequest }
  /** `to` is missing if the answer isn't of a sign-in that this browser started. */
  | { readonly error: 'cancelled' | 'failed'; readonly to?: Destination }
);

export interface GoogleSignIn {
  /** Google's address, and the cookie that ties its answer to this browser for `STATE_MS` at most. */
  start(request: SignInRequest): Promise<{ readonly location: string; readonly cookie: string }>;
  /** Reads Google's answer, a GET to `CALLBACK_PATH`. `sub` is the account's ID, which never changes. */
  finish(callback: Request): Promise<SignInResult>;
}

/** Where Google sends people back, under `API_ORIGIN`. Its console has the whole address. */
export const CALLBACK_PATH = '/auth/callback/google';

/** How long a person may take at Google. */
export const STATE_MS = 10 * 60_000;

/** The first three are Worker secrets, never in the repo: see docs/auth-setup.md. */
export interface GoogleBindings {
  readonly GOOGLE_CLIENT_ID?: string;
  readonly GOOGLE_CLIENT_SECRET?: string;
  /** Encrypts the cookie of a sign-in. Changing it only breaks those that are halfway. */
  readonly BETTER_AUTH_SECRET?: string;
  readonly API_ORIGIN?: string;
  /** Where the web version is. */
  readonly SITE_ORIGIN?: string;
}

export interface GoogleConfig {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly cookieSecret: string;
  readonly apiOrigin: string;
  readonly siteOrigin: string;
}

/** Undefined until everything is set. Then Google isn't offered. */
export function googleConfig(env: GoogleBindings): GoogleConfig | undefined {
  const {
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    BETTER_AUTH_SECRET: cookieSecret,
    API_ORIGIN: apiOrigin,
    SITE_ORIGIN: siteOrigin,
  } = env;
  return clientId && clientSecret && cookieSecret && apiOrigin && siteOrigin
    ? { clientId, clientSecret, cookieSecret, apiOrigin, siteOrigin }
    : undefined;
}

let loaded: Promise<GoogleSignIn> | undefined;

/**
 * Loads the library on first use, and once. The configuration can't change while the Worker runs.
 * `index.ts` does it when the Worker starts, because it takes more CPU than one request should.
 */
export function loadGoogleSignIn(config: GoogleConfig): Promise<GoogleSignIn> {
  loaded ??= import('./better-auth')
    .then(({ createGoogleSignIn }) => createGoogleSignIn(config))
    .catch((error: unknown) => {
      loaded = undefined; // The next one tries again.
      throw error;
    });
  return loaded;
}
