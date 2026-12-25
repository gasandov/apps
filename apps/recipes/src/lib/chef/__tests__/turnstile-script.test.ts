import { LOAD_LIMIT_MS, loadTurnstile } from '../turnstile-script';

type FakeScript = { onload?: () => void; remove: () => void };

/** Script tags on the page. */
let page: FakeScript[] = [];

beforeEach(() => {
  jest.useFakeTimers();
  page = [];
  Reflect.set(globalThis, 'document', {
    createElement: () => {
      const script: FakeScript = {
        remove: () => {
          page = page.filter((tag) => tag !== script);
        },
      };
      return script;
    },
    head: { appendChild: (script: FakeScript) => page.push(script) },
  });
});

afterEach(() => {
  jest.useRealTimers();
  Reflect.deleteProperty(globalThis, 'document');
  Reflect.deleteProperty(window, 'turnstile');
});

describe('loadTurnstile', () => {
  it('drops a script that hangs, so that the next check loads it again, once', async () => {
    const hung = expect(loadTurnstile()).rejects.toThrow();
    const [first] = page;
    await jest.advanceTimersByTimeAsync(LOAD_LIMIT_MS);
    await hung;
    expect(page).toHaveLength(0);

    const api = { render: () => 'id', remove: () => undefined };
    const loading = loadTurnstile();
    expect(page).toHaveLength(1);
    expect(page[0]).not.toBe(first);
    Reflect.set(window, 'turnstile', api);
    page[0]?.onload?.();
    await expect(loading).resolves.toBe(api);

    await expect(loadTurnstile()).resolves.toBe(api);
    expect(page).toHaveLength(1);
  });
});
