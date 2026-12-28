import FontAwesome6 from '@expo/vector-icons/FontAwesome6';
import type { FontSource } from 'expo-font';
import type { ComponentType } from 'react';
import type { ColorValue, OpaqueColorValue, TextProps } from 'react-native';

import type { IconName } from './icon-names';

type FontAwesome6Props = TextProps & {
  name: string;
  size?: number;
  color?: ColorValue;
  solid?: boolean;
  regular?: boolean;
};

// @expo/vector-icons types FontAwesome6 as `any`; this names the props the app uses.
const FontAwesome6Icon: ComponentType<FontAwesome6Props> = FontAwesome6;

/** The Font Awesome font files the app draws with, to load at startup (ADR 0018). */
export const ICON_FONTS: Record<string, FontSource> = {
  'FontAwesome6Free-Regular': FontAwesome6.font['FontAwesome6Free-Regular'],
  'FontAwesome6Free-Solid': FontAwesome6.font['FontAwesome6Free-Solid'],
};

export type IconGlyphProps = Readonly<
  TextProps & {
    name: IconName;
    size?: number;
    color?: string | OpaqueColorValue;
    outline: boolean;
  }
>;

/** One glyph of those fonts. On web they are smaller (see `icon-font.web.tsx`). */
export function IconGlyph({ outline, ...props }: IconGlyphProps) {
  return <FontAwesome6Icon regular={outline} solid={!outline} {...props} />;
}
