import createIconSet from '@expo/vector-icons/createIconSet';
import type { FontSource } from 'expo-font';

import outlineFont from '@/assets/fonts/recetas-icons-outline.woff2';
import solidFont from '@/assets/fonts/recetas-icons-solid.woff2';

import type { IconGlyphProps } from './icon-font';
import codes from './icon-codes.json';

const OutlineIcons = createIconSet(codes, 'RecetasIcons-Outline', outlineFont);
const SolidIcons = createIconSet(codes, 'RecetasIcons-Solid', solidFont);

/**
 * The fonts with only the glyphs of `icon-names.ts`, which `scripts/make-web-fonts.py` makes from
 * those of Font Awesome. The whole ones took 194 KB of the first visit.
 */
export const ICON_FONTS: Record<string, FontSource> = {
  'RecetasIcons-Outline': outlineFont,
  'RecetasIcons-Solid': solidFont,
};

export function IconGlyph({ outline, ...props }: IconGlyphProps) {
  const Icons = outline ? OutlineIcons : SolidIcons;
  return <Icons {...props} />;
}
