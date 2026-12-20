import { TURNSTILE_ORIGIN, TURNSTILE_SITE_KEY } from './config';

/** What the phone web view tells the app. */
export type WidgetMessage =
  | Readonly<{ type: 'token'; token: string }>
  | Readonly<{ type: 'interactive' }>
  | Readonly<{ type: 'error' }>;

/** Reads a web view message; anything unexpected is undefined. */
export function parseWidgetMessage(data: string): WidgetMessage | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(data);
  } catch {
    return undefined;
  }
  if (typeof raw !== 'object' || raw === null || !('type' in raw)) return undefined;
  if (raw.type === 'interactive' || raw.type === 'error') return { type: raw.type };
  if (raw.type === 'token' && 'token' in raw && typeof raw.token === 'string' && raw.token !== '') {
    return { type: 'token', token: raw.token };
  }
  return undefined;
}

/**
 * The page the phone web view loads. Managed mode with `interaction-only`: the widget stays
 * invisible unless Cloudflare needs a tap, and then says so (`interactive`) so the app can show it.
 */
export function buildWidgetHtml(siteKey: string = TURNSTILE_SITE_KEY): string {
  const options = JSON.stringify({ sitekey: siteKey, appearance: 'interaction-only' });
  return `<!DOCTYPE html>
<html>
<head>
<meta name="viewport" content="width=device-width, initial-scale=1">
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad" async defer></script>
</head>
<body style="margin:0;display:flex;justify-content:center;align-items:center;min-height:100vh">
<div id="widget"></div>
<script>
function post(message) { window.ReactNativeWebView.postMessage(JSON.stringify(message)); }
function onTurnstileLoad() {
  var options = ${options};
  options.callback = function (token) { post({ type: 'token', token: token }); };
  options['error-callback'] = function () { post({ type: 'error' }); };
  options['timeout-callback'] = function () { post({ type: 'error' }); };
  options['before-interactive-callback'] = function () { post({ type: 'interactive' }); };
  turnstile.render('#widget', options);
}
</script>
</body>
</html>`;
}

export const WIDGET_BASE_URL = TURNSTILE_ORIGIN;
