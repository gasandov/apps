import type { ReactNode } from 'react';

// No types for it here, and one more package only for them isn't worth it.
const { createRoot } = jest.requireActual<{
  createRoot: (element: Element) => { render: (node: ReactNode) => void; unmount: () => void };
}>('react-dom/client');

/** Runs components that draw nothing: Expo's tests have no page, so this has all that React needs. */
export function createTestRoot() {
  const node = { addEventListener: () => undefined, removeEventListener: () => undefined };
  const defaultView = { HTMLIFrameElement: class {} };
  const ownerDocument = { ...node, nodeType: 9, activeElement: null, defaultView };
  const place = { ...node, nodeType: 1, tagName: 'DIV', nodeName: 'DIV', ownerDocument };
  return createRoot(place as unknown as Element); // Nobody can write a whole one.
}
