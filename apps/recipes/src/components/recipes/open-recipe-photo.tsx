import { View } from 'react-native';

import { useOpenPhoto } from '@/components/recipes/cloud-photos-provider';
import { RecipePhoto } from '@/components/recipes/recipe-photo';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';

type OpenRecipePhotoProps = Readonly<{
  recipeId: string;
  title: string;
  /** This device's own photo, or '' for none. */
  photoUri: string;
  /** For the frame around it, which isn't there without a photo. */
  className: string;
}>;

const FRAME_CLASS = 'h-80 rounded-xl md:h-[420px]';

/** The photo of the recipe that is open. One that isn't on this device yet keeps its space. */
export function OpenRecipePhoto({ recipeId, title, photoUri, className }: OpenRecipePhotoProps) {
  const { uri, detail } = useOpenPhoto(recipeId, photoUri);
  if (detail === 'loading' || detail === 'later') {
    return (
      <View className={className}>
        <View className={`w-full items-center justify-center bg-muted px-6 ${FRAME_CLASS}`}>
          <Text className="text-center text-muted-foreground">
            {detail === 'loading' ? es.recipeDetail.photoLoading : es.recipeDetail.photoLater}
          </Text>
        </View>
      </View>
    );
  }
  return uri === '' ? null : (
    <View className={className}>
      <RecipePhoto
        uri={uri}
        size={detail}
        label={es.recipeDetail.photo(title)}
        className={FRAME_CLASS}
      />
    </View>
  );
}
