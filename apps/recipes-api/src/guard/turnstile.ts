import { isSuccessReply } from './parse';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Asks Cloudflare whether a Turnstile token is valid. Any failure counts as "not valid". */
export async function verifyTurnstile(
  token: string,
  secret: string,
  ip: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<boolean> {
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const res = await fetcher(VERIFY_URL, { method: 'POST', body });
    if (!res.ok) return false;
    return isSuccessReply(await res.json());
  } catch {
    return false;
  }
}
