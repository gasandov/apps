import { type StartPage, watchStart } from '../start-watch';

/** A page with a skeleton in its root, as the server sends it. */
function openPage() {
  const message = { hidden: true, childElementCount: 2 };
  const root = { hidden: false, childElementCount: 1 };
  const listeners = new Map<string, (event: Readonly<{ target: unknown }>) => void>();
  const page: StartPage = {
    document: { getElementById: (id) => (id === 'root' ? root : message) },
    addEventListener: (event, listener) => void listeners.set(event, listener),
    setTimeout: (action, ms) => setTimeout(action, ms),
  };
  // As `+html.tsx` does: from its text, so it can't use anything around it.
  const run: unknown = new Function(`return (${watchStart.toString()})`)();
  if (typeof run !== 'function') throw new Error('Not a function');
  run(page, 'message', 1000);
  const tell = (event: string, target: unknown) => {
    listeners.get(event)?.({ target });
    jest.advanceTimersByTime(0);
  };
  return {
    root,
    start: () => page.appStarted?.(),
    failFile: (tagName: string, rel?: string) => tell('error', { tagName, rel }),
    failCode: () => tell('error', page),
    finishLoading: () => tell('load', page),
    /** What the person sees. */
    shown: () => (message.hidden && !root.hidden ? 'app' : 'message'),
  };
}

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
  expect(page.shown()).toBe('app');
});

test('waits for slow scripts for as long as they take', () => {
  const page = openPage();
  jest.advanceTimersByTime(600_000);
  expect(page.shown()).toBe('app');
});

test.each([
  ['a script is missing', (page: ReturnType<typeof openPage>) => page.failFile('SCRIPT')],
  ['the code fails', (page: ReturnType<typeof openPage>) => page.failCode()],
])('says so at once when %s, and stops if the app starts anyway', (_name, fail) => {
  const page = openPage();
  fail(page);
  expect(page.shown()).toBe('message');
  page.start();
  expect(page.shown()).toBe('app');
});

test('says so when every script ran and nothing started', () => {
  const page = openPage();
  page.finishLoading();
  jest.advanceTimersByTime(999);
  expect(page.shown()).toBe('app');
  jest.advanceTimersByTime(1);
  expect(page.shown()).toBe('message');
});

test('says so without its styles, also if the app starts', () => {
  const page = openPage();
  page.failFile('LINK', 'stylesheet');
  page.start();
  expect(page.shown()).toBe('message');
});

test('ignores a photo or a preload that fails', () => {
  const page = openPage();
  page.failFile('IMG');
  page.failFile('LINK', 'preload');
  expect(page.shown()).toBe('app');
});

test('once started, leaves errors to the app unless it went away', () => {
  const page = openPage();
  page.start();
  page.failCode();
  page.failFile('SCRIPT');
  expect(page.shown()).toBe('app');
  page.root.childElementCount = 0;
  page.failCode();
  expect(page.shown()).toBe('message');
});
