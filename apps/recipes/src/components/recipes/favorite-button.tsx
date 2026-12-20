import { FavoriteIcon } from '@/components/recipes/favorite-icon';
import { Button } from '@/components/ui/button';
import { es } from '@/i18n/es';
import { useHasRow } from '@/store/hooks';
import { toggleFavorite } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

/** Round heart button that marks or unmarks a recipe as favorite; its label says what a tap will do. */
export function FavoriteButton({ recipeId }: Readonly<{ recipeId: string }>) {
  const store = useAppStore();
  const favorite = useHasRow('favorites', recipeId);
  return (
    <Button
      variant="outline"
      className="h-11 w-11 rounded-full p-0"
      accessibilityLabel={favorite ? es.favorites.remove : es.favorites.add}
      onPress={() => toggleFavorite(store, recipeId)}
    >
      <FavoriteIcon filled={favorite} size={20} />
    </Button>
  );
}
