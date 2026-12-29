/** The parts of `window` that this needs. */
export type FontsPage = Readonly<{
  document: Readonly<{ fonts?: Iterable<Readonly<{ load: () => Promise<unknown> }>> }>;
  requestAnimationFrame: (action: () => void) => unknown;
  setTimeout: (action: () => void) => unknown;
}>;

/**
 * Web page script: downloads every font the page declares, once its skeleton is on the screen.
 * Asked for earlier, they would delay it; left to the browser, they would wait for the first text,
 * which nobody could read meanwhile. `+html.tsx` inlines it with `toString()`, so it must stand
 * alone: no imports, helpers or outside names.
 */
export function loadFontsAfterPaint(page: FontsPage): void {
  // Browsers run this right before the first paint, which waits for the CSS.
  page.requestAnimationFrame(() => {
    page.setTimeout(() => {
      for (const font of page.document.fonts ?? []) {
        // Without a font there is still the one of the system.
        font.load().catch(() => undefined);
      }
    });
  });
}
