import { type StartPage, watchStart } from '../start-watch';

const SITE = 'https://app.test';
const SCRIPT = { tagName: 'SCRIPT', src: `${SITE}/_expo/static/js/web/entry-1.js` };
const STYLES = {
  tagName: 'LINK',
  rel: 'stylesheet',
  href: `${SITE}/_expo/static/css/global-1.css`,
};

/** A page with a skeleton in its root, as the server sends it. */
function openPage() {
  const message = { hidden: true, childElementCount: 2 };
  const root = { hidden: false, childElementCount: 1 };
  let hasRoot = true;
  let hasSkeleton = true;
  type Listener = (event: Readonly<{ target: unknown }>) => void;
  const listeners: { event: string; listener: Listener; capture?: boolean }[] = [];
  const page: StartPage = {
    location: { origin: SITE },
    document: {
      getElementById: (id) => {
        if (!hasRoot) return null;
        if (id === 'skeleton') return hasSkeleton ? root : null;
        return { root, message }[id] ?? null;
      },
    },
    addEventListener: (event, listener, capture) =>
      void listeners.push({ event, listener, capture }),
    setTimeout: (action, ms) => setTimeout(action, ms),
  };
  // As `+html.tsx` does: from its text, so it can't use anything around it.
  const run: unknown = new Function(`return (${watchStart.toString()})`)();
  if (typeof run !== 'function') throw new Error('Not a function');
  run(page, { messageId: 'message', skeletonId: 'skeleton', appFiles: '/_expo/', limitMs: 1000 });
  /** As browsers do: the error of a file only gets to those that listen with `capture`. */
  const tell = (name: string, target: unknown) => {
    listeners
      .filter(({ event, capture }) => event === name && (target === page || capture === true))
      .forEach(({ listener }) => listener({ target }));
    jest.advanceTimersByTime(0);
  };
  return {
    start: () => page.appStarted?.(),
    /** React shows a screen without the start signal, as on an address nobody knows. */
    replaceSkeleton: () => {
      hasSkeleton = false;
    },
    /** React takes everything away. */
    empty: () => {
      hasSkeleton = false;
      root.childElementCount = 0;
    },
    /** While the HTML is still arriving. */
    setRoot: (isThere: boolean) => {
      hasRoot = isThere;
    },
    failFile: (file: Readonly<Record<string, string>>) => tell('error', file),
    failCode: () => tell('error', page),
    finishLoading: () => tell('load', page),
    /** What the person sees: always one of them. */
    shown: () => ({ message: !message.hidden, app: !root.hidden }),
  };
}

const APP = { message: false, app: true };
const MESSAGE = { message: true, app: false };

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

test('shows the app if all goes well', () => {
  const page = openPage();
  page.finishLoading();
  page.start();
  jest.advanceTimersByTime(60_000);
  expect(page.shown()).toEqual(APP);
});

test('waits for slow scripts for as long as they take', () => {
  const page = openPage();
  jest.advanceTimersByTime(600_000);
  expect(page.shown()).toEqual(APP);
});

test('says at once that a script of the app is missing, and stops if it starts anyway', () => {
  const page = openPage();
  page.failFile(SCRIPT);
  expect(page.shown()).toEqual(MESSAGE);
  page.start();
  expect(page.shown()).toEqual(APP);
});

test('says so when every script ran and nothing started, until a slow phone does', () => {
  const page = openPage();
  page.finishLoading();
  jest.advanceTimersByTime(999);
  expect(page.shown()).toEqual(APP);
  jest.advanceTimersByTime(1);
  expect(page.shown()).toEqual(MESSAGE);
  page.start();
  expect(page.shown()).toEqual(APP);
});

test('says so without its styles, also if the app starts', () => {
  const page = openPage();
  page.failFile(STYLES);
  expect(page.shown()).toEqual(MESSAGE);
  page.start();
  expect(page.shown()).toEqual(MESSAGE);
});

test('remembers that the styles failed before the message was in the page', () => {
  const page = openPage();
  page.setRoot(false);
  page.failFile(STYLES);
  page.setRoot(true);
  expect(page.shown()).toEqual(APP);
  page.finishLoading();
  expect(page.shown()).toEqual(MESSAGE);
});

test.each([
  ['a script of an extension', { tagName: 'SCRIPT', src: 'chrome-extension://abc/_expo/a.js' }],
  ['a script that a filter blocks', { tagName: 'SCRIPT', src: 'https://other.test/a.js' }],
  ['another script of this site', { tagName: 'SCRIPT', src: `${SITE}/cdn-cgi/a.js` }],
  ['the CSS of an extension', { ...STYLES, href: 'chrome-extension://abc/a.css' }],
  ['a photo', { tagName: 'IMG', src: `${SITE}/_expo/a.png` }],
  ['a preload', { ...STYLES, rel: 'preload' }],
])('ignores that %s fails, before and after the start', (_name, file) => {
  const page = openPage();
  page.failFile(file);
  expect(page.shown()).toEqual(APP);
  page.start();
  page.failFile(file);
  expect(page.shown()).toEqual(APP);
});

test("ignores someone else's error before the start", () => {
  const page = openPage();
  page.failCode();
  expect(page.shown()).toEqual(APP);
});

test.each([
  ['after the start signal', (page: ReturnType<typeof openPage>) => page.start()],
  ['without it', (page: ReturnType<typeof openPage>) => page.replaceSkeleton()],
])('never covers an app that is running, %s', (_name, run) => {
  const page = openPage();
  run(page);
  page.finishLoading();
  page.failCode();
  page.failFile(SCRIPT);
  page.failFile(STYLES);
  jest.advanceTimersByTime(60_000);
  page.start();
  expect(page.shown()).toEqual(APP);
});

test.each([
  ['the code', (page: ReturnType<typeof openPage>) => page.failCode()],
  ['a script', (page: ReturnType<typeof openPage>) => page.failFile(SCRIPT)],
])('says so if %s fails and React takes the app away', (_name, fail) => {
  const page = openPage();
  page.start();
  page.empty();
  fail(page);
  expect(page.shown()).toEqual(MESSAGE);
});

test('says so if nothing is left when the time is over', () => {
  const page = openPage();
  page.start();
  page.finishLoading();
  page.empty();
  jest.advanceTimersByTime(1000);
  expect(page.shown()).toEqual(MESSAGE);
});
