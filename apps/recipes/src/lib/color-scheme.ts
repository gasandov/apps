/** How the app picks light or dark colors, chosen in Ajustes (ADR 0019). */
export type ColorScheme = 'system' | 'light' | 'dark';

/** The choices, in the order Ajustes shows them. */
export const COLOR_SCHEMES: readonly ColorScheme[] = ['system', 'light', 'dark'];

/**
 * Web only: the local-storage key that keeps a copy of the choice, so the page
 * script in `+html.tsx` can paint the right colors before the app loads.
 */
export const COLOR_SCHEME_STORAGE_KEY = 'recipes-color-scheme';

/** A saved value as a color scheme; anything unknown follows the system. */
export function parseColorScheme(value: unknown): ColorScheme {
  return value === 'light' || value === 'dark' ? value : 'system';
}

/**
 * Web page script: the choice saved under `key`, or 'system' when there is
 * none or storage is blocked. `+html.tsx` inlines it with `toString()`, so it
 * must stand alone: no imports, helpers or outside names but `window`.
 */
export function readSavedColorScheme(key: string): ColorScheme {
  try {
    const saved = window.localStorage.getItem(key);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}
