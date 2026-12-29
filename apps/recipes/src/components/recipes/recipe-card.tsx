import { Link } from 'expo-router';
import { useState } from 'react';
import { Image, View } from 'react-native';

import { useShownPhoto } from '@/components/recipes/cloud-photos-provider';
import { FavoriteButton } from '@/components/recipes/favorite-button';
import { Icon } from '@/components/icon';
import { HStack } from '@/components/ui/hstack';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { usePhotoSource } from '@/hooks/use-photo-source';
import { es } from '@/i18n/es';
import { placeholderTint } from '@/lib/recipe-grid';

type RecipeCardProps = Readonly<{
  id: string;
  title: string;
  /** e.g. "Mexicana · Guarnición"; empty when there is nothing to show. */
  subtitle: string;
  /** e.g. "35 min"; empty when the recipe has no time. */
  time: string;
  /** This device's own photo, or '' for none. A later one from another device shows instead. */
  photoUri: string;
  favorite: boolean;
}>;

/** A recipe without a photo: a soft food-colored tile with a plate icon. */
export function PhotoPlaceholder({
  id,
  iconSize = 36,
}: Readonly<{ id: string; iconSize?: number }>) {
  const tint = placeholderTint(id);
  return (
    <View className={`h-full w-full items-center justify-center ${tint.background}`}>
      <Icon name="utensils" size={iconSize} colorClassName={tint.icon} />
    </View>
  );
}

/**
 * One card in the recipes grid: the recipe's photo (or a placeholder), its
 * title and details; opens the recipe's detail screen. The heart marks it as
 * favorite without leaving the list.
 */
export function RecipeCard({ id, title, subtitle, time, photoUri, favorite }: RecipeCardProps) {
  const details = [subtitle, time].filter((part) => part !== '').join(es.recipes.detailsSeparator);
  const shownUri = useShownPhoto(id, photoUri);
  const source = usePhotoSource(shownUri, 'thumbnail');
  // The photo that failed to load, if any; a new photo gets a new try.
  const [failedUri, setFailedUri] = useState<string>();
  const showPhoto = shownUri !== '' && source !== undefined && failedUri !== shownUri;
  return (
    <View className="grow">
      <Link href={{ pathname: '/recipes/[id]', params: { id } }} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={es.recipes.cardLabel(
            favorite ? es.recipes.openFavoriteRecipe(title) : es.recipes.openRecipe(title),
            details,
          )}
          // A light tint on hover and press keeps the gray details readable (AA).
          className="grow overflow-hidden rounded-xl border border-border bg-card pb-3 active:bg-muted/50 web:hover:bg-muted/50 web:focus-visible:ring-2 web:focus-visible:ring-primary"
        >
          <View className="aspect-[4/3] w-full overflow-hidden bg-muted">
            {showPhoto ? (
              <Image
                // While a web photo loads, the muted frame keeps its space.
                source={source === '' || source === undefined ? undefined : { uri: source }}
                className="h-full w-full"
                resizeMode="cover"
                onError={() => setFailedUri(shownUri)}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            ) : (
              // No photo, or one that is missing or broken: never a blank tile.
              <PhotoPlaceholder id={id} />
            )}
          </View>
          <View className="gap-1 px-3 pt-2.5">
            <Text bold className="line-clamp-2 leading-snug">
              {title}
            </Text>
            {subtitle === '' ? null : (
              <Text size="sm" className="line-clamp-2 text-muted-foreground">
                {subtitle}
              </Text>
            )}
            {time === '' ? null : (
              <HStack space="xs" className="items-center">
                <Icon name="clock" outline size={14} colorClassName="accent-muted-foreground" />
                <Text size="sm" className="text-muted-foreground">
                  {time}
                </Text>
              </HStack>
            )}
          </View>
        </Pressable>
      </Link>
      {/* Beside the link, not inside it, so a tap on the heart never opens the recipe. */}
      <View className="absolute right-2 top-2">
        <FavoriteButton recipeId={id} title={title} plain />
      </View>
    </View>
  );
}
