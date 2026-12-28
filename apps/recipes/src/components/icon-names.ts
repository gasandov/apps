/**
 * The Font Awesome 6 Free glyphs that the app uses. The web version downloads fonts with only
 * these: after changing a list, run `uv run scripts/make-web-fonts.py` (a test says if it is
 * needed).
 */

/** Glyphs that only exist as solid shapes. */
export const SOLID_ICONS = [
  'arrows-rotate',
  'book-open',
  'camera',
  'cart-shopping',
  'chevron-down',
  'chevron-left',
  'chevron-right',
  'chevron-up',
  'circle-check',
  'circle-info',
  'copy',
  'file-import',
  'gear',
  'kitchen-set',
  'paper-plane',
  'magnifying-glass',
  'microphone',
  'minus',
  'plus',
  'pause',
  'play',
  'stop',
  'triangle-exclamation',
  'user-group',
  'utensils',
  'xmark',
] as const;

/** Glyphs that also have an outline ("regular") version. */
export const OUTLINABLE_ICONS = [
  'calendar-days',
  'clock',
  'heart',
  'pen-to-square',
  'square',
  'square-check',
  'trash-can',
] as const;

export type SolidGlyph = (typeof SOLID_ICONS)[number];
export type OutlinableGlyph = (typeof OUTLINABLE_ICONS)[number];
export type IconName = SolidGlyph | OutlinableGlyph;
