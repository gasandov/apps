import type { RemoveBackEntry } from './back-entry';

/** Longest to wait for the browser to go back; it normally takes a few milliseconds. */
const GO_BACK_TIMEOUT_MS = 1000;

/** The removal in progress. The next entry waits for it: going back is asynchronous. */
let removal: Promise<void> = Promise.resolve();

/** Same address and state as the page, so for the router both entries are the same screen. */
function pushCopy() {
  window.history.pushState(window.history.state, '', window.location.href);
}

function goBack(): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('popstate', done);
      resolve();
    };
    const timer = setTimeout(done, GO_BACK_TIMEOUT_MS);
    window.addEventListener('popstate', done);
    window.history.back();
  });
}

/**
 * Web: gives a dialog its own entry in the browser's history, so the back button reaches the
 * dialog and the page behind never changes. `onBack` says whether the dialog stays open; then it
 * gets a new entry, for the next time.
 */
export function addBackEntry(onBack: () => boolean): RemoveBackEntry {
  let wanted = true;
  let added = false;

  function onPopState() {
    added = onBack();
    if (added) pushCopy();
  }

  void removal.then(() => {
    if (!wanted) return;
    pushCopy();
    added = true;
    window.addEventListener('popstate', onPopState);
  });

  return () => {
    wanted = false;
    window.removeEventListener('popstate', onPopState);
    if (added) {
      added = false;
      removal = goBack();
    }
    return removal;
  };
}

/** Web: the browser asks before it reloads, closes or leaves the page. Returns how to stop it. */
export function warnBeforeUnload(): () => void {
  const ask = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener('beforeunload', ask);
  return () => window.removeEventListener('beforeunload', ask);
}
