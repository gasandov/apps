import { useCallback, useEffect, useState } from 'react';

import { registerTurnstileHost, type TokenRequest } from '@/lib/chef/turnstile';

/** Longest the user gets to pass the check when Cloudflare asks for a tap. */
const INTERACTIVE_TIMEOUT_MS = 90_000;

type TurnstileRequest = Readonly<{
  /** The check to run now, if any. A new object means a new widget. */
  request: TokenRequest | undefined;
  /** True once Cloudflare asks for a tap, so the widget must be seen. */
  interactive: boolean;
  showInteractive: () => void;
}>;

/** Makes the component a bot-check host while it is mounted, and ends checks that take too long. */
export function useTurnstileRequest(quietTimeoutMs: number): TurnstileRequest {
  const [request, setRequest] = useState<TokenRequest | undefined>();
  // The request and not a flag, so the next check starts invisible again.
  const [shown, setShown] = useState<TokenRequest | undefined>();
  const interactive = request !== undefined && shown === request;

  useEffect(() => registerTurnstileHost(setRequest), []);

  useEffect(() => {
    if (!request) return undefined;
    const timer = setTimeout(
      () => request.reject(new Error('Turnstile timed out')),
      interactive ? INTERACTIVE_TIMEOUT_MS : quietTimeoutMs,
    );
    return () => clearTimeout(timer);
  }, [request, interactive, quietTimeoutMs]);

  const showInteractive = useCallback(() => setShown(request), [request]);

  return { request, interactive, showInteractive };
}
