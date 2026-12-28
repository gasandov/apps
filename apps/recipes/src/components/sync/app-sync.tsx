import {
  createContext,
  type PropsWithChildren,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';

import { addLostRecipes } from '@/lib/sync/lost-recipes-text';
import type { MembershipStore } from '@/lib/sync/membership';
import type { LostRecipe } from '@/sync/lost-recipes';
import { SyncProvider } from '@/sync/sync-provider';

export type LostRecipes = Readonly<{ recipes: readonly LostRecipe[]; dismiss: () => void }>;

const LostRecipesContext = createContext<LostRecipes>({ recipes: [], dismiss: () => undefined });

/**
 * Connects the app to its sync space while this device is in one, and keeps the recipes whose
 * changes were lost until the person has seen the notice. Use inside StoreProvider.
 *
 * It gets the membership instead of importing it, so that the layout must create it, which is
 * before the recipes load: the first sync's mark is read then (see `createFirstSyncMark`).
 */
export function AppSync({
  membership,
  children,
}: Readonly<PropsWithChildren<{ membership: MembershipStore }>>) {
  const state = useSyncExternalStore(membership.watch, membership.getState, membership.getState);
  const [recipes, setRecipes] = useState<readonly LostRecipe[]>([]);
  const lost = useMemo(() => ({ recipes, dismiss: () => setRecipes([]) }), [recipes]);
  return (
    <SyncProvider
      access={state.status === 'member' ? state.access : undefined}
      onRecipesLost={(added) => setRecipes((before) => addLostRecipes(before, added))}
    >
      <LostRecipesContext value={lost}>{children}</LostRecipesContext>
    </SyncProvider>
  );
}

/** The recipes with recent changes that another device deleted, until dismissed. */
export const useLostRecipes = () => useContext(LostRecipesContext);
