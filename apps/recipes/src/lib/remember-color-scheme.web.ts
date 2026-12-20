import { COLOR_SCHEME_STORAGE_KEY, type ColorScheme } from './color-scheme';

/**
 * Web: keeps a copy of the choice where the page script in `+html.tsx` reads
 * it, so a reload paints the chosen colors from the first frame.
 */
export function rememberColorScheme(scheme: ColorScheme): void {
  try {
    localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, scheme);
  } catch {
    // Storage can be full or blocked; the page then starts with the system colors.
  }
}
