/** Web only: loads Cloudflare's Turnstile script, once per page. */
import { withTimeLimit } from '../time-limit';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
/** Shorter than the time a check gets, so a script that hangs is dropped before the next check. */
export const LOAD_LIMIT_MS = 25_000;

export type TurnstileApi = Readonly<{
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  remove: (widgetId: string) => void;
}>;

function isTurnstileApi(value: unknown): value is TurnstileApi {
  return (
    typeof value === 'object' &&
    value !== null &&
    'render' in value &&
    typeof value.render === 'function' &&
    'remove' in value &&
    typeof value.remove === 'function'
  );
}

let loading: Promise<TurnstileApi> | undefined;

function addScript(signal: AbortSignal): Promise<TurnstileApi> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      script.remove();
      reject(new Error('Turnstile did not load'));
    };
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api: unknown = Reflect.get(window, 'turnstile');
      if (isTurnstileApi(api)) resolve(api);
      else fail();
    };
    script.onerror = fail;
    signal.addEventListener('abort', fail);
    document.head.appendChild(script);
  });
}

export function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= withTimeLimit(LOAD_LIMIT_MS, addScript).catch((error: unknown) => {
    loading = undefined; // let the next call try again
    throw error;
  });
  return loading;
}
