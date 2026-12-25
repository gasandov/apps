import { useEffect, useEffectEvent } from 'react';

import { useAddRecipe } from '@/components/recipes/add/add-recipe-provider';
import { useGoBack } from '@/hooks/use-go-back';
import type { AddRecipeStep } from '@/lib/add-recipe/dialog-state';

type OpenAddRecipeProps = Readonly<{ step: AddRecipeStep }>;

/**
 * A route that is no longer a page: it opens the dialog over the previous screen, or over the
 * recipe list when there is none, and leaves no trace in the history.
 */
export function OpenAddRecipe({ step }: OpenAddRecipeProps) {
  const openAddRecipe = useAddRecipe();
  const goBack = useGoBack();
  const redirect = useEffectEvent(() => {
    goBack();
    openAddRecipe(step);
  });

  useEffect(() => redirect(), []);

  return null;
}
