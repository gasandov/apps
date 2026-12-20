/** Public values for the CHEF API. Nothing here is secret: the Turnstile site key is meant to be public. */

const DEFAULT_API_URL = 'https://recipes-api.apps-recipes-api.workers.dev';

/** Set EXPO_PUBLIC_API_URL to point a build at another API (for example `wrangler dev` on localhost). */
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? DEFAULT_API_URL;

export const TURNSTILE_SITE_KEY = '0x4AAAAAAG5MsHxpdl6h1FPt';

/** A page on a host the widget allows; the phone web view loads its HTML as if it came from here. */
export const TURNSTILE_ORIGIN = 'https://recipes.apps-recipes-api.workers.dev';
