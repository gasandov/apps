import { hashSecret, isRecord, isToken, newToken } from '@apps/shared';

import type { KeyValueStorage } from '../chef/device-id';

import type { GoogleProof } from './client';
import type { TakenLink } from './sync-link';

/** Only of this tab, which is the one that Google comes back to. It lasts while the tab is open. */
export const SIGN_IN_KEY = 'recipes.googleSignIn';
/** How long the server waits for an answer from Google. */
const SIGN_IN_LIMIT_MS = 10 * 60_000;

/** Why a sign-in with Google brought nothing. In all of them nothing has changed. */
export type SignInProblem =
  /** The person said no to Google. */
  | 'cancelled'
  | 'failed'
  /** Too many sign-ins from this network today (UTC). */
  | 'daily_limit'
  /** They came back without an answer: with the back button, or it never came. */
  | 'noAnswer'
  /** The answer is of a sign-in that this tab didn't start, or no longer remembers. */
  | 'notOurs';

export type SignInResult = Readonly<{ proof: GoogleProof }> | Readonly<{ problem: SignInProblem }>;

export type GoogleSignIn = Readonly<{
  /** Notes a new sign-in, and gives the address that starts it. Rejects if it can't be kept. */
  begin: () => Promise<string>;
  /** What came of it. Forgets it, as each one is good for one answer. */
  end: (link?: Exclude<TakenLink, { kind: 'code' }>) => SignInResult | undefined;
}>;

type Deps = Readonly<{
  /** The tab's own. Each call may throw. */
  storage: KeyValueStorage & Readonly<{ removeItem: (key: string) => void }>;
  apiUrl: string;
}>;

/**
 * The trip to Google and back, which leaves the page. The app keeps a secret and sends only its hash,
 * so the answer is good for nobody else, and nobody can bring a person into another account with a link.
 */
export function createGoogleSignIn({ storage, apiUrl }: Deps): GoogleSignIn {
  /** The secret of the sign-in that was started here, and forgets it. */
  function takeStarted(): string | undefined {
    try {
      const saved: unknown = JSON.parse(storage.getItem(SIGN_IN_KEY) ?? 'null');
      storage.removeItem(SIGN_IN_KEY);
      if (!isRecord(saved) || typeof saved.verifier !== 'string' || typeof saved.at !== 'number') {
        return undefined;
      }
      return Math.abs(Date.now() - saved.at) < SIGN_IN_LIMIT_MS ? saved.verifier : undefined;
    } catch {
      return undefined;
    }
  }

  return {
    async begin() {
      const verifier = newToken();
      const challenge = await hashSecret(verifier);
      storage.setItem(SIGN_IN_KEY, JSON.stringify({ verifier, at: Date.now() }));
      return `${apiUrl}/auth/start?to=web&challenge=${challenge}`;
    },
    end(link) {
      const verifier = takeStarted();
      if (link === undefined) {
        return verifier === undefined ? undefined : { problem: 'noAnswer' };
      }
      if (link.kind === 'googleError') {
        const { error } = link;
        return { problem: error === 'cancelled' || error === 'daily_limit' ? error : 'failed' };
      }
      return verifier !== undefined && isToken(link.grant)
        ? { proof: { grant: link.grant, verifier } }
        : { problem: 'notOurs' };
    },
  };
}
