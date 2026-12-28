/** Public values for the CHEF API. Nothing here is secret: the Turnstile site key is meant to be public. */

const DEFAULT_API_URL = 'https://recipes-api.apps-recipes-api.workers.dev';

/** Set EXPO_PUBLIC_API_URL to point a build at another API (for example `wrangler dev` on localhost). */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL;

const DEFAULT_TURNSTILE_SITE_KEY = '0x4AAAAAAG5MsHxpdl6h1FPt';

/**
 * Set EXPO_PUBLIC_TURNSTILE_SITE_KEY to one of Cloudflare's published test keys to try the bot
 * check locally. The live API refuses their tokens, so it also needs EXPO_PUBLIC_API_URL.
 */
export const TURNSTILE_SITE_KEY =
  process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY ?? DEFAULT_TURNSTILE_SITE_KEY;

/** Where the web version of the app is. Phones have no other way to know it. */
export const WEB_APP_ORIGIN = 'https://recipes.apps-recipes-api.workers.dev';

/** A page on a host the widget allows; the phone web view loads its HTML as if it came from here. */
export const TURNSTILE_ORIGIN = WEB_APP_ORIGIN;
