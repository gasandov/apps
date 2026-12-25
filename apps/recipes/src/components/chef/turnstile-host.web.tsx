import { useEffect, useRef } from 'react';

import type { TurnstileHostProps } from '@/components/chef/turnstile-host';
import { useTurnstileRequest } from '@/hooks/use-turnstile-request';
import { es } from '@/i18n/es';
import { TURNSTILE_SITE_KEY } from '@/lib/chef/config';
import { loadTurnstile } from '@/lib/chef/turnstile-script';

/** Longest the invisible check may take, loading Cloudflare's script included. */
const QUIET_TIMEOUT_MS = 30_000;

/**
 * Web: runs the Turnstile bot check in the corner of the page. `interaction-only` keeps it
 * invisible unless Cloudflare needs a click. Mounted at the app root and inside each dialog that
 * calls CHEF: there it is above the dialog and inside its focus trap, so the keyboard reaches it.
 */
export function TurnstileHost({ topOnPhones = false }: TurnstileHostProps) {
  const { request, interactive, showInteractive } = useTurnstileRequest(QUIET_TIMEOUT_MS);
  const corner = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!request || !corner.current) return undefined;
    // A throwaway element per check: Cloudflare fills it, React never touches it.
    const container = document.createElement('div');
    corner.current.appendChild(container);
    let stopped = false;
    let removeWidget: (() => void) | undefined;
    loadTurnstile()
      .then((api) => {
        if (stopped) return;
        const widgetId = api.render(container, {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: 'interaction-only',
          callback: request.resolve,
          'before-interactive-callback': showInteractive,
          'error-callback': () => request.reject(new Error('Turnstile failed')),
        });
        removeWidget = () => api.remove(widgetId);
      })
      .catch(() => request.reject(new Error('Turnstile did not load')));
    return () => {
      stopped = true;
      removeWidget?.();
      container.remove();
    };
  }, [request, showInteractive]);

  return (
    <div
      ref={corner}
      className={`fixed right-4 z-[1000] ${topOnPhones ? 'top-4 md:bottom-4 md:top-auto' : 'bottom-4'}`}
      role={interactive ? 'group' : undefined}
      aria-label={interactive ? es.chef.botCheckTitle : undefined}
    />
  );
}
