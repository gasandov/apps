import { TURNSTILE_SITE_KEY } from './config';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TIMEOUT_MS = 30_000;

type TurnstileApi = Readonly<{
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

function loadApi(): Promise<TurnstileApi> {
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api: unknown = Reflect.get(window, 'turnstile');
      if (isTurnstileApi(api)) resolve(api);
      else reject(new Error('Turnstile did not load'));
    };
    script.onerror = () => reject(new Error('Turnstile did not load'));
    document.head.appendChild(script);
  }).catch((error: unknown) => {
    loading = undefined; // let the next call try again
    throw error instanceof Error ? error : new Error('Turnstile did not load');
  });
  return loading;
}

/**
 * Web: renders the widget into a throwaway element. `interaction-only` keeps it invisible
 * unless Cloudflare needs a click, and then it shows itself in the corner of the page.
 */
export async function getTurnstileToken(): Promise<string> {
  const api = await loadApi();
  const container = document.createElement('div');
  container.style.position = 'fixed';
  container.style.right = '16px';
  container.style.bottom = '16px';
  container.style.zIndex = '1000';
  document.body.appendChild(container);

  return new Promise<string>((resolve, reject) => {
    let widgetId: string | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      if (widgetId !== undefined) api.remove(widgetId);
      container.remove();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Turnstile timed out'));
    }, TIMEOUT_MS);
    widgetId = api.render(container, {
      sitekey: TURNSTILE_SITE_KEY,
      appearance: 'interaction-only',
      callback: (token: string) => {
        cleanup();
        resolve(token);
      },
      'error-callback': () => {
        cleanup();
        reject(new Error('Turnstile failed'));
      },
    });
  });
}
