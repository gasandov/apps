import { Link } from 'expo-router';
import { useState } from 'react';
import { Image, View } from 'react-native';

import { FavoriteIcon } from '@/components/recipes/favorite-icon';
import { ThemedIonicons } from '@/components/themed-icon';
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
  /** The recipe's photo URI, or '' for none. */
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
      <ThemedIonicons
        name="restaurant-outline"
        size={iconSize}
        colorClassName={tint.icon}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </View>
  );
}

/**
 * One card in the recipes grid: the recipe's photo (or a placeholder), its
 * title and details; opens the recipe's detail screen.
 */
export function RecipeCard({ id, title, subtitle, time, photoUri, favorite }: RecipeCardProps) {
  const details = [subtitle, time].filter((part) => part !== '').join(es.recipes.detailsSeparator);
  const source = usePhotoSource(photoUri, 'thumbnail');
  // The photo that failed to load, if any; a new photo gets a new try.
  const [failedUri, setFailedUri] = useState<string>();
  const showPhoto = photoUri !== '' && source !== undefined && failedUri !== photoUri;
  return (
    <Link href={{ pathname: '/recipes/[id]', params: { id } }} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={es.recipes.cardLabel(
          favorite ? es.recipes.openFavoriteRecipe(title) : es.recipes.openRecipe(title),
          details,
        )}
        // A light tint on hover and press keeps the gray details readable (AA).
        className="h-full overflow-hidden rounded-xl border border-border bg-card pb-3 active:bg-muted/50 web:hover:bg-muted/50 web:focus-visible:ring-2 web:focus-visible:ring-primary"
      >
        <View className="aspect-[4/3] w-full overflow-hidden bg-muted">
          {showPhoto ? (
            <Image
              // While a web photo loads, the muted frame keeps its space.
              source={source === '' || source === undefined ? undefined : { uri: source }}
              className="h-full w-full"
              resizeMode="cover"
              onError={() => setFailedUri(photoUri)}
              accessibilityElementsHidden
              importantForAccessibility="no"
            />
          ) : (
            // No photo, or one that is missing or broken: never a blank tile.
            <PhotoPlaceholder id={id} />
          )}
          {favorite ? (
            <View className="absolute right-2 top-2 size-8 items-center justify-center rounded-full bg-card">
              <FavoriteIcon filled size={16} />
            </View>
          ) : null}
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
              <ThemedIonicons
                name="time-outline"
                size={14}
                colorClassName="accent-muted-foreground"
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
              <Text size="sm" className="text-muted-foreground">
                {time}
              </Text>
            </HStack>
          )}
        </View>
      </Pressable>
    </Link>
  );
}
