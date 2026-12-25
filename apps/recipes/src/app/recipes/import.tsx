import { OpenAddRecipe } from '@/components/recipes/add/open-add-recipe';

/** Was a page; old links open the «Nueva receta» dialog at importing. */
export default function ImportRecipeLink() {
  return <OpenAddRecipe step="import" />;
}
