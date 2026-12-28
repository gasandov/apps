import type { TextProps } from 'react-native';
import { withUniwind } from 'uniwind';

import { IconGlyph } from './icon-font';
import type { IconName, OutlinableGlyph } from './icon-names';

export type { IconName };

const ThemedIconGlyph = withUniwind(IconGlyph);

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
    <ThemedIconGlyph
      name={name}
      outline={outline}
      {...props}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
