import {
  catchSyncLinks,
  codeInLink,
  hasLink,
  LINK_MARKS,
  type LinkPage,
  SYNC_ADDRESS,
  syncLinkOf,
  takeLink,
} from '../sync-link';

const CODE = '0123456789ABCDEFGHJKMNPQRSTV';
const SHOWN = '0123-4567-89AB-CDEF-GHJK-MNPQ-RSTV';
const SITE = 'https://app.test';

/** A browser's page and its history. The router's own listener comes after the script's. */
function openPage(address: string) {
  const url = new URL(address, SITE);
  const listeners: { event: string; listener: () => void }[] = [];
  const entries: { state: unknown; path: string }[] = [
    { state: null, path: url.pathname + url.search + url.hash },
  ];
  const seenByRouter: string[] = [];
  const last = () => entries.at(-1) ?? { state: null, path: '' };
  const page: LinkPage = {
    get location() {
      return { hash: new URL(last().path, SITE).hash };
    },
    history: {
      get state() {
        return last().state;
      },
      replaceState(state: unknown, _title: string, path: string) {
        entries[entries.length - 1] = { state, path };
      },
    },
    addEventListener: (event, listener) => void listeners.push({ event, listener }),
  };
  // As `+html.tsx` does: from its text, so it can't use anything around it.
  const run: unknown = new Function(`return (${catchSyncLinks.toString()})`)();
  if (typeof run !== 'function') throw new Error('Not a function');
  run(page, LINK_MARKS, SYNC_ADDRESS);
  page.addEventListener('popstate', () => void seenByRouter.push(last().path));
  /** In the order of browsers. */
  const tell = () =>
    ['popstate', 'hashchange'].forEach((name) =>
      listeners.filter(({ event }) => event === name).forEach(({ listener }) => listener()),
    );
  return {
    page,
    entries,
    seenByRouter,
    /** Another address in the same tab, which doesn't load the page again. */
    goTo(path: string) {
      entries.push({ state: null, path });
      tell();
    },
    back() {
      entries.pop();
      tell();
    },
  };
}

it('makes a link with the code only after #, and reads it back', () => {
  const link = new URL(syncLinkOf(SHOWN, SITE));
  expect(link.pathname + link.search).toBe('/settings');
  expect(link.hash).toBe(`#sync=${CODE}`);
  const { page } = openPage(link.href);
  expect(takeLink(page)).toEqual({ kind: 'code', code: SHOWN });
});

it.each([
  ['with dashes', SHOWN],
  ['in lowercase', CODE.toLowerCase()],
  ['with spaces', SHOWN.replaceAll('-', '%20')],
  ['with a dot after it', `${CODE}.`],
  ['with something that another app added', `${CODE}&from=chat`],
])('reads a code %s', (_name, text) => {
  expect(codeInLink(text)).toBe(SHOWN);
});

it.each([
  ['too short', CODE.slice(1), CODE.slice(1)],
  ['too long', `${CODE}A`, `${CODE}A`],
  ['a letter that codes do not have', `U${CODE.slice(1)}`, `U${CODE.slice(1)}`],
  ['words after it', `${CODE}%20hola`, `${CODE} hola`],
  ['broken', '%E0%A4%A', ''],
  ['empty', '', ''],
  ['very long', 'A'.repeat(5000), 'A'.repeat(60)],
])('fills in what there is if it is not a code: %s', (_name, text, expected) => {
  expect(codeInLink(text)).toBe(expected);
});

it('takes the code out of the address at once, and gives it only once', () => {
  const { page, entries } = openPage(`/settings#sync=${CODE}`);
  expect(entries).toEqual([{ state: null, path: SYNC_ADDRESS }]);
  expect(takeLink(page)).toEqual({ kind: 'code', code: SHOWN });
  expect(takeLink(page)).toBeUndefined();
  expect(JSON.stringify(page)).not.toContain(CODE);
});

it('finds nothing after loading again', () => {
  const { entries } = openPage(`/settings#sync=${CODE}`);
  expect(takeLink(openPage(entries[0]?.path ?? '').page)).toBeUndefined();
});

it.each(['/settings', '/settings#top', '/settings?sync=1', '/#synced'])(
  'leaves other addresses alone: %s',
  (path) => {
    const { page, entries } = openPage(path);
    expect(entries).toEqual([{ state: null, path }]);
    expect(takeLink(page)).toBeUndefined();
  },
);

it('reads a link opened in the same tab before the router, and not when going back', () => {
  const { page, goTo, back, seenByRouter } = openPage('/settings');
  goTo(`/settings#sync=${CODE}`);
  expect(takeLink(page)).toEqual({ kind: 'code', code: SHOWN });
  goTo('/menu');
  back();
  back();
  expect(takeLink(page)).toBeUndefined();
  expect(seenByRouter).toEqual([SYNC_ADDRESS, '/menu', SYNC_ADDRESS, '/settings']);
});

it('has nothing to read on phones, with or without a window', () => {
  expect(takeLink()).toBeUndefined();
});

it.each([
  ['#google=abc123', { kind: 'google', grant: 'abc123' }],
  ['#google-error=cancelled', { kind: 'googleError', error: 'cancelled' }],
])('takes the answer of Google out of the address too: %s', (hash, link) => {
  const { page, entries } = openPage(`/settings${hash}`);
  expect(entries).toEqual([{ state: null, path: SYNC_ADDRESS }]);
  expect(hasLink(page)).toBe(true);
  expect(takeLink(page)).toEqual(link);
  expect(hasLink(page)).toBe(false);
  expect(takeLink(page)).toBeUndefined();
});
