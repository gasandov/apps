import FontAwesome6 from '@expo/vector-icons/FontAwesome6';
import type { FontSource } from 'expo-font';
import type { ComponentType } from 'react';
import type { ColorValue, TextProps } from 'react-native';
import { withUniwind } from 'uniwind';

/** Font Awesome 6 Free glyphs the app uses that only exist as solid shapes. */
type SolidGlyph =
  | 'arrows-rotate'
  | 'book-open'
  | 'camera'
  | 'cart-shopping'
  | 'chevron-down'
  | 'chevron-left'
  | 'chevron-right'
  | 'chevron-up'
  | 'circle-check'
  | 'circle-info'
  | 'copy'
  | 'file-import'
  | 'gear'
  | 'kitchen-set'
  | 'paper-plane'
  | 'magnifying-glass'
  | 'microphone'
  | 'minus'
  | 'plus'
  | 'pause'
  | 'play'
  | 'stop'
  | 'triangle-exclamation'
  | 'user-group'
  | 'utensils'
  | 'xmark';

/** Glyphs that also have an outline ("regular") version in Font Awesome 6 Free. */
type OutlinableGlyph =
  'calendar-days' | 'clock' | 'heart' | 'pen-to-square' | 'square' | 'square-check' | 'trash-can';

export type IconName = SolidGlyph | OutlinableGlyph;

type FontAwesome6Props = TextProps & {
  name: string;
  size?: number;
  color?: ColorValue;
  solid?: boolean;
  regular?: boolean;
};

// @expo/vector-icons types FontAwesome6 as `any`; this names the props the app uses.
const FontAwesome6Icon: ComponentType<FontAwesome6Props> = FontAwesome6;
const ThemedFontAwesome6 = withUniwind(FontAwesome6Icon);

/** The Font Awesome font files the app draws with, to load at startup (ADR 0018). */
export const ICON_FONTS: Record<string, FontSource> = {
  'FontAwesome6Free-Regular': FontAwesome6.font['FontAwesome6Free-Regular'],
  'FontAwesome6Free-Solid': FontAwesome6.font['FontAwesome6Free-Solid'],
};

type IconProps = Readonly<
  Omit<TextProps, 'children'> & {
    size: number;
    /** A theme color class, e.g. `accent-muted-foreground`. */
    colorClassName: string;
  } & (
      | { name: IconName; outline?: never }
      | {
          name: OutlinableGlyph;
          /** The outline version instead of the solid one. */
          outline?: boolean;
        }
    )
>;

/**
 * A Font Awesome 6 Free icon (ADR 0018), drawn from a font and colored with a
 * theme class: `<Icon name="heart" size={16} colorClassName="accent-favorite" />`.
 *
 * Always decorative: the glyph is a private-use character that screen readers
 * would read as a symbol, so whatever holds the icon carries the label.
 */
export function Icon({ name, outline = false, ...props }: IconProps) {
  return (
    <ThemedFontAwesome6
      name={name}
      regular={outline}
      solid={!outline}
      {...props}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
