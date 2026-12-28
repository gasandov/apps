/**
 * Runs only for what the site has no file for, and not when a current browser opens a page:
 * Cloudflare answers those by itself (`assets` in `wrangler.jsonc`).
 *
 * Without it, a script or font of another version of the app would be answered with the page and,
 * because of `public/_headers`, kept for a year under that name: the app would never open again
 * for whoever got it.
 */
type Env = Readonly<{ ASSETS: Readonly<{ fetch: (request: Request) => Promise<Response> }> }>;

/** Where the files with a hash in their name are. The same paths as in `public/_headers`. */
export const HASHED_FOLDERS = ['/_expo/static/', '/assets/'] as const;

const site = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (HASHED_FOLDERS.some((folder) => pathname.startsWith(folder))) {
      // Not kept: the file may be there in a moment, if a deploy is still on its way.
      return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    // Old browsers and link previews don't say that they are opening a page.
    return env.ASSETS.fetch(request);
  },
};

export default site;
