/** Takes the entry out of the history; resolves once the browser is back on the page's own entry. */
export type RemoveBackEntry = () => Promise<void>;

/** Phones have no browser history: Android's back button already goes to the dialog. */
export function addBackEntry(_onBack: () => boolean): RemoveBackEntry {
  return () => Promise.resolve();
}

export function skipLeftoverEntries(): () => void {
  return () => undefined;
}

/** Nothing to do on phones, where the app can't be reloaded by mistake. */
export function warnBeforeUnload(): () => void {
  return () => undefined;
}
