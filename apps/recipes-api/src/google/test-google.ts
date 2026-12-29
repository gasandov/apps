import { isRecord } from '../guard/parse';
import type { Database } from '../sync/database';
import { prepare, sql } from '../sync/sql';
import { accountOf, spend, type GrantProof } from './grants';

/** Test only: what the fake Google puts in its token, and is asked to do. The test makes the code. */
export interface FakeCode {
  readonly sub: string;
  /** The `code_challenge` of the address, as Google remembers it for its code. */
  readonly pkce: string;
  /** Claims other than those of a good token. */
  readonly claims?: Readonly<Record<string, unknown>>;
  /** Instead of the whole token. `null`: none at all. */
  readonly idToken?: string | null;
}

/** What nobody may find anywhere afterwards. */
export const PERSON = {
  email: 'persona.de.prueba@example.com',
  name: 'Persona De Prueba',
  picture: 'https://example.com/retrato.jpg',
};
export const GOOGLE_TOKENS = {
  access_token: 'google-access-token',
  refresh_token: 'google-refresh-token',
};
export const CLIENT = { id: 'client-id.example', secret: 'client-secret-example' };

const base64url = (text: string) =>
  btoa(text).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export const codeFrom = (code: FakeCode) => base64url(JSON.stringify(code));

async function pkceOf(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(String.fromCharCode(...new Uint8Array(digest)));
}

/** Google's answer to a code. Unlike the real one, it takes the same code again. */
async function exchange(form: URLSearchParams): Promise<Response> {
  const code = form.get('code') ?? '';
  const asked: unknown = JSON.parse(atob(code.replaceAll('-', '+').replaceAll('_', '/')));
  const isGood =
    isRecord(asked) &&
    asked.pkce === (await pkceOf(form.get('code_verifier') ?? '')) &&
    form.get('client_id') === CLIENT.id &&
    form.get('client_secret') === CLIENT.secret;
  if (!isGood) {
    return Response.json({ error: 'invalid_grant', error_description: code }, { status: 400 });
  }
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: 'https://accounts.google.com',
    aud: CLIENT.id,
    sub: asked.sub,
    iat: now,
    exp: now + 3600,
    email_verified: true,
    ...PERSON,
    ...(isRecord(asked.claims) && asked.claims),
  };
  const idToken = [{ alg: 'RS256', kid: 'test' }, claims, 'signature']
    .map((part) => base64url(JSON.stringify(part)))
    .join('.');
  const { idToken: instead = idToken } = asked;
  return Response.json({
    ...GOOGLE_TOKENS,
    ...(instead !== null && { id_token: instead }),
    expires_in: 3599,
    token_type: 'Bearer',
    scope: 'openid https://www.googleapis.com/auth/userinfo.email',
  });
}

/** What the log says if the server calls any other address. */
export const OTHER_CALL = 'Called another address';

/** Puts it in the place of `fetch` for Google's one address that the server calls. */
export function fakeGoogle(target: { fetch: typeof fetch }): void {
  const before = target.fetch;
  target.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === 'https://oauth2.googleapis.com/token') {
      return exchange(new URLSearchParams(await request.text()));
    }
    console.error(OTHER_CALL);
    return before(input, init);
  };
}

/** Uses up a grant for nothing, and says whose account it was. */
export async function spendGrant(
  db: Database,
  proof: GrantProof,
  now = Date.now(),
): Promise<string | undefined> {
  const [found] = await db.batch([
    prepare(db, sql`SELECT ${await accountOf(proof, now)} AS account`),
    prepare(db, await spend(proof, now, sql`TRUE`)),
  ]);
  const [row] = found?.results ?? [];
  return isRecord(row) && typeof row.account === 'string' ? row.account : undefined;
}
