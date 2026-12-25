import { createContext, type ReactNode, use, useCallback, useReducer } from 'react';

import { AddRecipeDialog } from '@/components/recipes/add/add-recipe-dialog';
import { addRecipeDialog, type AddRecipeStep, CLOSED } from '@/lib/add-recipe/dialog-state';

type OpenAddRecipe = (step?: AddRecipeStep) => void;

const AddRecipeContext = createContext<OpenAddRecipe | null>(null);

/** Holds the one «Nueva receta» dialog of the app, so any screen can open it. */
export function AddRecipeProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [state, dispatch] = useReducer(addRecipeDialog, CLOSED);
  const open = useCallback<OpenAddRecipe>(
    (step = 'choose') => dispatch({ type: 'open', step }),
    [],
  );

  return (
    <AddRecipeContext value={open}>
      {children}
      <AddRecipeDialog state={state} dispatch={dispatch} />
    </AddRecipeContext>
  );
}

/** Opens the «Nueva receta» dialog, at the choices or at a step. Does nothing if it is open. */
export function useAddRecipe(): OpenAddRecipe {
  const open = use(AddRecipeContext);
  if (open === null) {
    throw new Error('useAddRecipe must be used inside AddRecipeProvider');
  }
  return open;
}
