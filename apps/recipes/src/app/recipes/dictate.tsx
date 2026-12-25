import { OpenAddRecipe } from '@/components/recipes/add/open-add-recipe';

/** Was a page; old links open the «Nueva receta» dialog at dictation. */
export default function DictateRecipeLink() {
  return <OpenAddRecipe step="dictate" />;
}
