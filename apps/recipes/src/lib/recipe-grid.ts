/**
 * How many recipe cards fit in a row of a page `width` points wide (the page,
 * not the window: see `pageWidth`): two on phones (the owner's choice), three
 * on laptops, four on wide screens, so cards stay about phone-card size on the
 * web.
 */
export function gridColumns(width: number): number {
  if (width >= 900) {
    return 4;
  }
  return width >= 600 ? 3 : 2;
}

/**
 * Theme classes for the tile of a recipe without a photo: a soft tint of one
 * of the `placeholder-*` theme colors, with its icon in the full color. Whole
 * class names, so Tailwind finds them in the source.
 */
export const PLACEHOLDER_TINTS = [
  { background: 'bg-placeholder-1/15', icon: 'accent-placeholder-1' },
  { background: 'bg-placeholder-2/15', icon: 'accent-placeholder-2' },
  { background: 'bg-placeholder-3/15', icon: 'accent-placeholder-3' },
  { background: 'bg-placeholder-4/15', icon: 'accent-placeholder-4' },
  { background: 'bg-placeholder-5/20', icon: 'accent-placeholder-5' },
  { background: 'bg-placeholder-6/15', icon: 'accent-placeholder-6' },
] as const;

export type PlaceholderTint = (typeof PLACEHOLDER_TINTS)[number];

/**
 * The tint of a recipe's placeholder, picked from its id so a recipe keeps its
 * color across renders and devices, and neighbors usually differ.
 */
export function placeholderTint(id: string): PlaceholderTint {
  let hash = 0;
  for (const char of id) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return PLACEHOLDER_TINTS[hash % PLACEHOLDER_TINTS.length] ?? PLACEHOLDER_TINTS[0];
}
