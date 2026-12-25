import { addBackEntry, skipLeftoverEntries, warnBeforeUnload } from '../back-entry.web';

/** A browser with one page in the tab before this one. Going back is asynchronous, as in browsers. */
function fakeWindow() {
  const target = new EventTarget();
  const entries: unknown[] = ['before', { id: 'list' }];
  let index = 1;
  const history = {
    get state() {
      return entries[index];
    },
    pushState(state: unknown) {
      index += 1;
      entries.splice(index, Infinity, state);
    },
    back() {
      setTimeout(() => {
        index -= 1;
        target.dispatchEvent(new Event('popstate'));
      }, 0);
    },
  };
  return {
    window: {
      history,
      location: { href: 'https://app.test/' },
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
    },
    position: () => index,
    goForward() {
      index += 1;
      target.dispatchEvent(new Event('popstate'));
    },
  };
}

const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
let browser: ReturnType<typeof fakeWindow>;

beforeEach(() => {
  browser = fakeWindow();
  Object.defineProperty(globalThis, 'window', { value: browser.window, configurable: true });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'window', original);
  else Reflect.deleteProperty(globalThis, 'window');
});

async function pressBack() {
  browser.window.history.back();
  await settle();
}

describe('addBackEntry', () => {
  it('copies the entry of the page, so the router sees the same screen', async () => {
    addBackEntry(() => false);
    await settle();
    expect(browser.position()).toBe(2);
    expect(browser.window.history.state).toMatchObject({ id: 'list' });
  });

  it('is gone before the next page is opened', async () => {
    const onBack = jest.fn(() => false);
    const remove = addBackEntry(onBack);
    await settle();
    await remove();
    expect(browser.position()).toBe(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('is removed only once', async () => {
    const remove = addBackEntry(() => false);
    await settle();
    await Promise.all([remove(), remove()]);
    await settle();
    expect(browser.position()).toBe(1);
  });

  it('is used up by the back button when the dialog closes', async () => {
    const remove = addBackEntry(() => false);
    await settle();
    await pressBack();
    await remove();
    await settle();
    expect(browser.position()).toBe(1);
  });

  it('comes back each time the dialog stays open', async () => {
    const onBack = jest.fn(() => true);
    addBackEntry(onBack);
    await settle();
    await pressBack();
    await pressBack();
    expect(onBack).toHaveBeenCalledTimes(2);
    expect(browser.position()).toBe(2);
  });

  it('waits for the last one to go when the dialog opens again at once', async () => {
    const remove = addBackEntry(() => false);
    await settle();
    void remove();
    addBackEntry(() => false);
    await settle();
    expect(browser.position()).toBe(2);
  });

  it('adds nothing for a dialog that closed at once', async () => {
    await addBackEntry(() => false)();
    await settle();
    expect(browser.position()).toBe(1);
  });
});

describe('skipLeftoverEntries', () => {
  it('steps over the entry of a closed dialog, reached with the forward button', async () => {
    const stop = skipLeftoverEntries();
    addBackEntry(() => false);
    await settle();
    await pressBack();
    browser.goForward();
    await settle();
    expect(browser.position()).toBe(1);
    stop();
  });

  it('leaves an open dialog alone when Back asks', async () => {
    const stop = skipLeftoverEntries();
    addBackEntry(() => true);
    await settle();
    await pressBack();
    expect(browser.position()).toBe(2);
    stop();
  });
});

describe('warnBeforeUnload', () => {
  function leavePage() {
    const event = new Event('beforeunload', { cancelable: true });
    browser.window.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it('makes the browser ask until it is stopped', () => {
    const stop = warnBeforeUnload();
    expect(leavePage()).toBe(true);
    stop();
    expect(leavePage()).toBe(false);
  });
});
