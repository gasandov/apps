/**
 * Widest a page's content grows: the full width on phones, two thirds of the
 * window from Tailwind's `md` up. Headers use it too, so they line up.
 * Keep it in step with `pageWidth`.
 */
export const PAGE_WIDTH_CLASS = 'md:max-w-2/3';

/** Where Tailwind's `md` starts, in points. */
const MD_BREAKPOINT = 768;

/** The width `PAGE_WIDTH_CLASS` gives a page in a window `windowWidth` points wide. */
export function pageWidth(windowWidth: number): number {
  return windowWidth >= MD_BREAKPOINT ? (windowWidth * 2) / 3 : windowWidth;
}
