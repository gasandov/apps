import { useState } from 'react';
import { Image, View } from 'react-native';

import { useShownPhoto } from '@/components/recipes/cloud-photos-provider';
import { PhotoPlaceholder } from '@/components/recipes/recipe-card';
import { usePhotoSource } from '@/hooks/use-photo-source';

type RecipeThumbnailProps = Readonly<{
  recipeId: string;
  /** This device's own photo, or '' for none. A later one from another device shows instead. */
  photoUri: string;
}>;

/** A small square recipe photo for list rows, or the recipe's placeholder tile. Decorative. */
export function RecipeThumbnail({ recipeId, photoUri }: RecipeThumbnailProps) {
  const shownUri = useShownPhoto(recipeId, photoUri);
  const source = usePhotoSource(shownUri, 'thumbnail');
  const [failedUri, setFailedUri] = useState<string>();
  const showPhoto = shownUri !== '' && source !== undefined && failedUri !== shownUri;
  return (
    <View
      className="h-14 w-14 overflow-hidden rounded-md bg-muted"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {showPhoto ? (
        <Image
          source={source === '' ? undefined : { uri: source }}
          className="h-full w-full"
          resizeMode="cover"
          onError={() => setFailedUri(shownUri)}
        />
      ) : (
        <PhotoPlaceholder id={recipeId} iconSize={22} />
      )}
    </View>
  );
}
