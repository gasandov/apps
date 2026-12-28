import { withTimeLimit } from './time-limit';

/** What the CHEF and sync clients share: one call to our API, and how a guest introduces itself. */

/** How long to wait for the body of an error, once its status says that it failed. */
export const ERROR_BODY_MS = 5_000;

export const DEVICE_ID_HEADER = 'X-Device-Id';

export type GuestDeps = Readonly<{
  getDeviceId: () => string;
  /** A fresh single-use Turnstile token (the bot check); the signal cancels the check. */
  getTurnstileToken: (signal?: AbortSignal) => Promise<string>;
}>;

/** An answer read whole. `body` is undefined if it isn't JSON, or if that of an error is late. */
export type ApiAnswer = Pick<Response, 'status' | 'ok' | 'headers'> & Readonly<{ body: unknown }>;

/** `offline`: no answer came back at all. `unavailable`: out of time. */
export type NoAnswer = 'offline' | 'unavailable';

/**
 * Sends a request and reads its JSON answer. It is aborted after `until` (ms), or by that signal.
 * It never rejects, and tells nothing of the error, which could name the address or a header.
 */
export async function callApi(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  until: number | AbortSignal,
): Promise<ApiAnswer | NoAnswer> {
  async function ask(signal: AbortSignal): Promise<ApiAnswer | NoAnswer> {
    let res: Response;
    try {
      res = await fetcher(url, { ...init, signal });
    } catch {
      return 'offline'; // No network, or the server is unreachable.
    }
    const reading: Promise<unknown> = res.json().catch(() => undefined);
    const body = res.ok
      ? await reading
      : await withTimeLimit(ERROR_BODY_MS, () => reading).catch(() => undefined);
    return { status: res.status, ok: res.ok, headers: res.headers, body };
  }

  return typeof until === 'number'
    ? withTimeLimit(until, ask).catch(() => 'unavailable')
    : ask(until);
}

/** The headers of a request that anyone may make. Undefined if the bot check fails. */
export async function guestHeaders(
  { getDeviceId, getTurnstileToken }: GuestDeps,
  signal?: AbortSignal,
): Promise<Readonly<Record<string, string>> | undefined> {
  let token: string;
  try {
    token = await getTurnstileToken(signal);
  } catch {
    return undefined;
  }
  return { [DEVICE_ID_HEADER]: getDeviceId(), 'X-Turnstile-Token': token };
}
