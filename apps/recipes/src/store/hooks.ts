import * as UiReact from 'tinybase/ui-react/with-schemas';

import type { AppSchemas } from './create-store';
import { type DeletedRecipe, deletedRecipesFromTable, liveRecipes } from './recently-deleted';

// Type assertion kept on purpose: TinyBase ships its React hooks untyped and
// documents this cast as the way to type them for an app's schema
// (https://tinybase.org/guides/schemas/schema-based-typing/). It lives only here.
const TypedUiReact = UiReact as UiReact.WithSchemas<AppSchemas>;

/**
 * Reactive reads from the app store. Each hook re-renders only the component
 * that calls it, and only when the data it reads changes.
 */
export const { Provider: TinyBaseProvider, useHasRow, useValue } = TypedUiReact;

/** A whole table. Not that of the recipes, which also has the deleted ones: use `useRecipes`. */
export const useTable = <TableId extends Exclude<keyof AppSchemas[0], 'recipes'>>(
  tableId: TableId,
) => TypedUiReact.useTable(tableId);

/** The recipes that the person has, without those recently deleted. */
export const useRecipes = () => liveRecipes(TypedUiReact.useTable('recipes'));

/** Those of «Eliminadas recientemente», the last one deleted first. */
export const useDeletedRecipes = (): DeletedRecipe[] =>
  deletedRecipesFromTable(TypedUiReact.useTable('recipes'));
