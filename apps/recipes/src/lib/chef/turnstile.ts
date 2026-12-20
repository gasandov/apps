/**
 * Native: the Turnstile bot check runs in a web view (`TurnstileHost`, mounted once at the app root).
 * This module is the bridge: `getTurnstileToken()` asks the host for a token and waits for it.
 */

export type TokenRequest = Readonly<{
  resolve: (token: string) => void;
  reject: (reason: Error) => void;
}>;

let host: ((request: TokenRequest) => void) | undefined;
// One check at a time: the web view serves a single request, so calls wait in line.
let line: Promise<unknown> = Promise.resolve();

/** Called by the host component; returns the function that removes it. */
export function registerTurnstileHost(handler: (request: TokenRequest) => void): () => void {
  host = handler;
  return () => {
    if (host === handler) host = undefined;
  };
}

function askHost(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (host) host({ resolve, reject });
    else reject(new Error('No Turnstile host is mounted'));
  });
}

/** A fresh single-use token. Rejects when the check fails, times out or the user cancels it. */
export function getTurnstileToken(): Promise<string> {
  const result = line.then(askHost);
  line = result.catch(() => undefined);
  return result;
}
