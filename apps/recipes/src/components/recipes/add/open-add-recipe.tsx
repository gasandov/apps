import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent } from 'react';
import { Platform } from 'react-native';

import { useAddRecipe } from '@/components/recipes/add/add-recipe-provider';
import { useGoBack } from '@/hooks/use-go-back';
import type { AddRecipeStep } from '@/lib/add-recipe/dialog-state';

type OpenAddRecipeProps = Readonly<{ step: AddRecipeStep }>;

/**
 * A route that is no longer a page: it opens the dialog and leaves no trace in the history. On web
 * the dialog opens over the recipe list; on phones, over the screen the user was on, if any.
 */
export function OpenAddRecipe({ step }: OpenAddRecipeProps) {
  const openAddRecipe = useAddRecipe();
  const router = useRouter();
  const goBack = useGoBack();
  const leave = useEffectEvent(() => (Platform.OS === 'web' ? router.replace('/') : goBack()));
  const open = useEffectEvent(() => openAddRecipe(step));

  useEffect(() => {
    leave();
    // Opens once this route is gone: on web, the dialog adds its history entry over the new page.
    return () => open();
  }, []);

  return null;
}
