import { FavoriteIcon } from '@/components/recipes/favorite-icon';
import { Button } from '@/components/ui/button';
import { es } from '@/i18n/es';
import { useHasRow } from '@/store/hooks';
import { toggleFavorite } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

type FavoriteButtonProps = Readonly<{
  recipeId: string;
  /** Names the recipe in the label, where several recipes are on screen. */
  title?: string;
}>;

/** Round heart button that marks or unmarks a recipe as favorite; its label says what a tap will do. */
export function FavoriteButton({ recipeId, title }: FavoriteButtonProps) {
  const store = useAppStore();
  const favorite = useHasRow('favorites', recipeId);
  const action = favorite ? es.favorites.remove : es.favorites.add;
  return (
    <Button
      variant="outline"
      className="h-11 w-11 rounded-full bg-card p-0"
      accessibilityLabel={title === undefined ? action : es.favorites.ofRecipe(action, title)}
      onPress={() => toggleFavorite(store, recipeId)}
    >
      <FavoriteIcon filled={favorite} size={20} />
    </Button>
  );
}
