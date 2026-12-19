import { Image } from 'react-native';

import { usePhotoSource } from '@/hooks/use-photo-source';

type RecipePhotoProps = Readonly<{
  /** A saved or just-picked photo URI; nothing is drawn for ''. */
  uri: string;
  label: string;
}>;

/** A recipe photo at 4:3, as wide as its container; the screen decides its corners. */
export function RecipePhoto({ uri, label }: RecipePhotoProps) {
  const source = usePhotoSource(uri);
  // No photo, or a saved one that is missing: draw nothing.
  if (uri === '' || source === undefined) {
    return null;
  }
  return (
    <Image
      // While a web photo loads, keep its space so the page doesn't jump.
      source={source === '' ? undefined : { uri: source }}
      className="aspect-[4/3] w-full bg-muted"
      resizeMode="cover"
      accessibilityLabel={label}
    />
  );
}
