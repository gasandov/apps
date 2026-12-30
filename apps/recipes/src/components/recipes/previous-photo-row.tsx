import { View } from 'react-native';

import { CardButton } from '@/components/card-button';
import { RecipePhoto } from '@/components/recipes/recipe-photo';
import { Text } from '@/components/ui/text';
import { usePreviousPhoto } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';
import { daysLeft } from '@/store/deletion-clock';
import type { ReplacedPhoto } from '@/store/recipe-photos';

type PreviousPhotoRowProps = Readonly<{
  photo: ReplacedPhoto;
  /** Its place in the list, from 1: nothing else tells it apart for who doesn't see it. */
  position: number;
  title: string;
  today: Date;
  /** Undefined while it can't be recovered, as without a connection. */
  onRecover?: () => void;
}>;

/** A photo that the recipe had, which is downloaded once this shows, and how to have it back. */
export function PreviousPhotoRow({
  photo: { id, replacedAt },
  position,
  title,
  today,
  onRecover,
}: PreviousPhotoRowProps) {
  const strings = es.previousPhotos;
  const { uri, isComing } = usePreviousPhoto(id);
  const days = daysLeft(replacedAt, today.getTime());
  return (
    <View role="listitem" className="gap-3 rounded-xl border border-border bg-card p-4">
      {uri === '' ? (
        <View className="h-48 items-center justify-center rounded-lg bg-muted px-4">
          <Text className="text-center text-muted-foreground">
            {isComing ? es.recipeDetail.photoLoading : strings.notHere}
          </Text>
        </View>
      ) : (
        <RecipePhoto
          uri={uri}
          size="thumbnail"
          label={strings.photo(position, title)}
          className="h-48 rounded-lg"
        />
      )}
      {/* They wrap, so that large text doesn't leave the card. */}
      <View className="flex-row flex-wrap items-center justify-between gap-3">
        <Text className="shrink">{days === undefined ? '' : es.deletedRecipes.daysLeft(days)}</Text>
        {/* Not one that can't be seen: the recipe would seem not to change. */}
        {onRecover === undefined || uri === '' ? null : (
          <CardButton
            label={strings.recover}
            spokenLabel={strings.recoverLabel(position)}
            onPress={onRecover}
          />
        )}
      </View>
    </View>
  );
}
