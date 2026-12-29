import { Image } from 'react-native';

import { usePhotoSource } from '@/hooks/use-photo-source';
import type { PhotoSize } from '@/lib/photo-files';

type RecipePhotoProps = Readonly<{
  /** A saved or just-picked photo URI; nothing is drawn for ''. */
  uri: string;
  label: string;
  /** Sets the frame's height (or aspect ratio); the photo fits inside it. */
  className: string;
  /** 'thumbnail' while this device has nothing better. */
  size?: PhotoSize;
}>;

/** A whole recipe photo, never cropped, as wide as its container. */
export function RecipePhoto({ uri, label, className, size }: RecipePhotoProps) {
  const source = usePhotoSource(uri, size);
  // No photo, or a saved one that is missing: draw nothing.
  if (uri === '' || source === undefined) {
    return null;
  }
  return (
    <Image
      // While a web photo loads, keep its space so the page doesn't jump.
      source={source === '' ? undefined : { uri: source }}
      className={`w-full bg-muted ${className}`}
      resizeMode="contain"
      accessibilityLabel={label}
    />
  );
}
