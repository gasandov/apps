import { View } from 'react-native';

import { CardButton } from '@/components/card-button';
import { RecipeThumbnail } from '@/components/menu/recipe-thumbnail';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { quoteTitle } from '@/lib/sync/lost-recipes-text';
import { daysLeft } from '@/store/deletion-clock';
import type { DeletedRecipe } from '@/store/recently-deleted';

type DeletedRecipeRowProps = Readonly<{
  recipe: DeletedRecipe;
  today: Date;
  onRecover: () => void;
  onDeleteForGood: () => void;
}>;

/** A recipe of «Eliminadas recientemente», and what can be done with it. */
export function DeletedRecipeRow({
  recipe: { id, title, photoUri, deletedAt },
  today,
  onRecover,
  onDeleteForGood,
}: DeletedRecipeRowProps) {
  const strings = es.deletedRecipes;
  const name = quoteTitle(title);
  const days = daysLeft(deletedAt, today.getTime());
  return (
    <View role="listitem" className="gap-3 rounded-xl border border-border bg-card p-4">
      <HStack space="md" className="items-center">
        <RecipeThumbnail recipeId={id} photoUri={photoUri} />
        <View className="flex-1 gap-1">
          <Text bold className="line-clamp-3 leading-snug">
            {title === '' ? es.sync.lost.untitled : title}
          </Text>
          {days === undefined ? null : (
            <Text size="sm" className="text-muted-foreground">
              {strings.daysLeft(days)}
            </Text>
          )}
        </View>
      </HStack>
      {/* They wrap, so that large text doesn't leave the card. */}
      <HStack space="md" className="flex-wrap">
        <CardButton
          label={strings.recover}
          spokenLabel={strings.recoverLabel(name)}
          onPress={onRecover}
        />
        <CardButton
          label={strings.deleteForGood}
          spokenLabel={strings.deleteForGoodLabel(name)}
          onPress={onDeleteForGood}
        />
      </HStack>
    </View>
  );
}
