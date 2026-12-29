import type { waitingDraft as phones } from './waiting-draft';

const KEY = 'recipes-imported-draft';

/** Runs `action`, or gives `otherwise` if the browser blocks its storage or it is full. */
function attempt<T>(action: () => T, otherwise: T): T {
  try {
    return action();
  } catch {
    // The draft still waits in memory, which is enough unless the page loads again.
    return otherwise;
  }
}

/** Web: the draft of this tab, which is still there if the page loads again. */
export const waitingDraft: typeof phones = {
  read: () => attempt(() => sessionStorage.getItem(KEY), null),
  write(text) {
    // First, so that if the new one doesn't fit, the one before it doesn't come back.
    waitingDraft.clear();
    attempt(() => sessionStorage.setItem(KEY, text), undefined);
  },
  clear: () => attempt(() => sessionStorage.removeItem(KEY), undefined),
};
