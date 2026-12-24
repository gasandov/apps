/**
 * Widest a page's content grows: the full width on phones, two thirds of the
 * window from Tailwind's `md` up. Headers use it too, so they line up.
 * Keep it in step with `pageWidth`.
 */
export const PAGE_WIDTH_CLASS = 'md:max-w-2/3';

/** Side padding of every page and of the header above it: 16 points on phones, 24 from `md` up. */
export const PAGE_PADDING_CLASS = 'px-4 md:px-6';

/**
 * The same side padding for pages made of cells that add their own 6 points
 * (`p-1.5`), so cells and page headings still end up at 16 and 24.
 */
export const GRID_PADDING_CLASS = 'px-2.5 md:px-4.5';

/** Where Tailwind's `md` starts, in points. */
const MD_BREAKPOINT = 768;

/** The width `PAGE_WIDTH_CLASS` gives a page in a window `windowWidth` points wide. */
export function pageWidth(windowWidth: number): number {
  return windowWidth >= MD_BREAKPOINT ? (windowWidth * 2) / 3 : windowWidth;
}
