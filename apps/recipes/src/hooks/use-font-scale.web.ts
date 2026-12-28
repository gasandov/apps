import { useSyncExternalStore } from 'react';

/** The size in pixels of text at its normal size. */
const NORMAL_SIZE = 16;

export function readFontScale(): number {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return 1; // The static page.
  }
  const size = parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  return size > 0 ? size / NORMAL_SIZE : 1;
}

/** No event says that it changed, but the page is laid out again and each render reads it. */
function watch(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** As on phones. React Native's own is always 1 on web, whatever the browser's text size. */
export const useFontScale = () => useSyncExternalStore(watch, readFontScale, () => 1);
