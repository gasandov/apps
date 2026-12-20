import { Icon } from '@/components/icon';

type FavoriteIconProps = Readonly<{
  /** Filled heart when true, outline when false. */
  filled: boolean;
  size: number;
}>;

/** The heart shown on favorite recipes. Decorative: nearby text says the same. */
export function FavoriteIcon({ filled, size }: FavoriteIconProps) {
  return (
    <Icon
      name="heart"
      outline={!filled}
      size={size}
      colorClassName="accent-favorite"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
