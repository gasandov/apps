import { formatSyncCode, parseSyncCode } from '@apps/shared';

/** The part of Ajustes that a notice or a link opens, in its address. */
export const SYNC_SECTION = 'sync';

/** Where a link leads once its code is out of the address. */
export const SYNC_ADDRESS = `/settings?section=${SYNC_SECTION}`;
/** What comes before the code in a link. After `#`, which browsers never send to a server. */
export const LINK_MARK = '#sync=';
/** More than a code takes, also with its dashes. Anyone can write a link. */
const LONGEST_TEXT = 60;

/** The address that opens the web version with this code filled in (decision 0029). */
export function syncLinkOf(code: string, origin: string): string {
  return `${origin}/settings${LINK_MARK}${code.replaceAll('-', '')}`;
}

/** What to fill in from the text after `LINK_MARK`: the code with its dashes, or what there is. */
export function codeInLink(text: string): string {
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // Not written by this app. What it says is shown as it came.
  }
  // A message may add a dot after the link, or an app something of its own.
  const [typed = ''] = decoded.split(/[^\p{L}\p{N}\s\-–—]/u, 1);
  const code = parseSyncCode(typed);
  return code === undefined ? typed.slice(0, LONGEST_TEXT) : formatSyncCode(code);
}

/** What comes before the API's answer after signing in with Google (`docs/hosting.md`). */
const GOOGLE_MARK = '#google=';
const GOOGLE_ERROR_MARK = '#google-error=';
/** What the page's script takes out of the address. */
export const LINK_MARKS = [LINK_MARK, GOOGLE_MARK, GOOGLE_ERROR_MARK] as const;

/** The parts of `window` that a link needs. */
export type LinkPage = Readonly<{
  location: Readonly<{ hash: string }>;
  history: Pick<History, 'state' | 'replaceState'>;
  addEventListener: (event: 'popstate' | 'hashchange', listener: () => void) => void;
}> & {
  /** What a link has from `#` on, until somebody reads it. Only in memory. */
  syncLinkText?: string;
};

declare global {
  interface Window {
    syncLinkText?: string;
  }
}

/**
 * Web page script: takes the secret of a link, or of an answer from Google, out of the address, before
 * anything else can see it, and keeps it for `takeLink`. Also for a link opened in a tab that already
 * has the app, which doesn't load the page again: it listens before the router does, so the router
 * never gets the secret. `+html.tsx` inlines it with `toString()`, so it must stand alone: no imports,
 * helpers or outside names.
 */
export function catchSyncLinks(page: LinkPage, marks: readonly string[], address: string): void {
  function take() {
    const { hash } = page.location;
    if (marks.some((mark) => hash.startsWith(mark))) {
      page.history.replaceState(page.history.state, '', address);
      page.syncLinkText = hash;
    }
  }
  take();
  page.addEventListener('popstate', take);
  page.addEventListener('hashchange', take);
}

export type TakenLink =
  | Readonly<{ kind: 'code'; code: string }>
  | Readonly<{ kind: 'google'; grant: string }>
  | Readonly<{ kind: 'googleError'; error: string }>;

/** Whether `takeLink` has something to give. */
export const hasLink = (page: LinkPage | undefined = globalThis.window): boolean =>
  page?.syncLinkText !== undefined;

/** What the link that opened the app brought, if any, and only once. */
export function takeLink(page: LinkPage | undefined = globalThis.window): TakenLink | undefined {
  // There is a `window` on phones too, where nothing sets it.
  const text = page?.syncLinkText;
  if (page === undefined || text === undefined) {
    return undefined;
  }
  delete page.syncLinkText;
  if (text.startsWith(GOOGLE_MARK)) {
    return { kind: 'google', grant: text.slice(GOOGLE_MARK.length) };
  }
  if (text.startsWith(GOOGLE_ERROR_MARK)) {
    return { kind: 'googleError', error: text.slice(GOOGLE_ERROR_MARK.length) };
  }
  return { kind: 'code', code: codeInLink(text.slice(LINK_MARK.length)) };
}
