import { act, createElement } from 'react';

// Not a normal import: react-dom has no types here.
const { createRoot } = jest.requireActual('react-dom/client');

/**
 * What React needs from a page to mount a component that draws nothing. The app's Jest preset
 * can't run in jsdom, and there is no React testing library here.
 */
function fakeContainer() {
  const document = {
    nodeType: 9,
    addEventListener: () => undefined,
    defaultView: { HTMLIFrameElement: class {} },
  };
  return {
    nodeType: 1,
    nodeName: 'DIV',
    tagName: 'DIV',
    ownerDocument: document,
    addEventListener: () => undefined,
  };
}

/** Mounts a component that only uses the hook. `rerender` runs it again, e.g. with other arguments. */
export async function renderHook<T>(useHook: () => T) {
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  const results: T[] = [];
  let useCurrent = useHook;
  function Screen() {
    results.push(useCurrent());
    return null;
  }
  const root = createRoot(fakeContainer());
  const render = () => act(async () => root.render(createElement(Screen)));
  await render();
  return {
    /** What the hook returned last. */
    current(): T {
      const last = results.at(-1);
      if (last === undefined) throw new Error('The hook returned nothing');
      return last;
    },
    rerender(useNext: () => T) {
      useCurrent = useNext;
      return render();
    },
    unmount: () => act(async () => root.unmount()),
  };
}
