import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { deviceStorage } from '@/lib/chef/device-storage';
import { createKept, type Kept } from '@/lib/sync/kept';
import { addLostRecipes, NONE_LOST, parseLostRecipes } from '@/lib/sync/lost-recipes-text';
import type { MembershipStore } from '@/lib/sync/membership';
import { membershipStorage } from '@/lib/sync/membership-storage';
import {
  addDismissed,
  delayOf,
  nextProblem,
  NONE_DISMISSED,
  parseDismissed,
  stillDismissed,
  type SyncProblem,
} from '@/lib/sync/sync-problem';
import { findTooLarge, type TooLarge } from '@/lib/sync/too-large';
import { useAppStore } from '@/store/store-provider';
import type { LostRecipe } from '@/sync/lost-recipes';
import { SyncProvider, useSync } from '@/sync/sync-provider';
import type { AppSyncState } from '@/sync/sync-switch';

export const LOST_RECIPES_KEY = 'recipes.syncLostRecipes';
export const DISMISSED_KEY = 'recipes.syncDismissed';

/** Next to the recipes and not in the secure storage: only the secrets need that one. */
const place = { storage: deviceStorage, watch: membershipStorage.watch };
const keptLost = createKept({
  ...place,
  key: LOST_RECIPES_KEY,
  parse: parseLostRecipes,
  empty: NONE_LOST,
});
const keptDismissed = createKept({
  ...place,
  key: DISMISSED_KEY,
  parse: parseDismissed,
  empty: NONE_DISMISSED,
});

export type SyncNotices = Readonly<{
  /** The recipes with changes that another device deleted, until dismissed. */
  lost: Readonly<{ recipes: readonly LostRecipe[]; dismiss: () => void }>;
  /** Why sync needs the person, once it has lasted a while and until dismissed. */
  problem: SyncProblem | undefined;
  dismissProblem: () => void;
  /** The text that made sync stop, if that was it. At once, also if the notice was dismissed. */
  tooLarge: TooLarge | undefined;
}>;

const SyncNoticesContext = createContext<SyncNotices>({
  lost: { recipes: NONE_LOST, dismiss: () => undefined },
  problem: undefined,
  dismissProblem: () => undefined,
  tooLarge: undefined,
});

const noWatch = () => () => undefined;

/** Reads nothing on a device that isn't in a space. */
function useKept<Value>(kept: Kept<Value>, empty: Value, isMember: boolean): Value {
  const getState = isMember ? kept.getState : () => empty;
  return useSyncExternalStore(isMember ? kept.watch : noWatch, getState, getState);
}

/** Forgets what is kept of a space when the device leaves it, or joins another one. */
function useForgetOnLeaving(status: ReturnType<MembershipStore['getState']>['status']) {
  const before = useRef(status);
  useEffect(() => {
    // `unreadable` may be only for a while, and then it is still the same space.
    if (before.current !== status && (before.current === 'none' || status === 'none')) {
      keptLost.clear();
      keptDismissed.clear();
    }
    before.current = status;
  }, [status]);
}

/** The problem that sync has now, once it has lasted a while. */
function useLastingProblem(state: AppSyncState, tooLarge: TooLarge | undefined) {
  const [problem, setProblem] = useState<SyncProblem>();
  const [lasting, setLasting] = useState<SyncProblem>();
  const next = nextProblem(problem, state, tooLarge);
  if (next !== problem) {
    setProblem(next);
  }
  useEffect(() => {
    if (problem === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => setLasting(problem), delayOf(problem));
    return () => clearTimeout(timer);
  }, [problem]);
  return lasting === next ? next : undefined;
}

function SyncNoticesProvider({
  isMember,
  children,
}: Readonly<PropsWithChildren<{ isMember: boolean }>>) {
  const store = useAppStore();
  const { state } = useSync();
  const lostRecipes = useKept(keptLost, NONE_LOST, isMember);
  const dismissed = useKept(keptDismissed, NONE_DISMISSED, isMember);
  const tooLarge = useMemo(
    () =>
      state.status === 'stopped' &&
      (state.reason === 'spaceFull' || state.reason === 'partTooLarge')
        ? findTooLarge(store)
        : undefined,
    [state, store],
  );
  const problem = useLastingProblem(state, tooLarge);

  useEffect(() => {
    if (isMember) {
      keptDismissed.update((before) => stillDismissed(before, state));
    }
  }, [isMember, state]);

  const notices = useMemo(
    () => ({
      lost: { recipes: lostRecipes, dismiss: keptLost.clear },
      problem:
        isMember && problem !== undefined && !dismissed.includes(problem.key) ? problem : undefined,
      dismissProblem() {
        if (problem !== undefined) {
          keptDismissed.update((before) => addDismissed(before, problem));
        }
      },
      tooLarge,
    }),
    [lostRecipes, isMember, problem, dismissed, tooLarge],
  );
  return <SyncNoticesContext value={notices}>{children}</SyncNoticesContext>;
}

/**
 * Connects the app to its sync space while this device is in one, and knows what the notices have to
 * say about it. Use inside StoreProvider.
 *
 * It gets the membership instead of importing it, so that the layout must create it, which is
 * before the recipes load: the first sync's mark is read then (see `createFirstSyncMark`).
 */
export function AppSync({
  membership,
  children,
}: Readonly<PropsWithChildren<{ membership: MembershipStore }>>) {
  const state = useSyncExternalStore(membership.watch, membership.getState, membership.getState);
  useForgetOnLeaving(state.status);
  return (
    <SyncProvider
      access={state.status === 'member' ? state.access : undefined}
      onRecipesLost={(added) => keptLost.update((before) => addLostRecipes(before, added))}
    >
      <SyncNoticesProvider isMember={state.status === 'member'}>{children}</SyncNoticesProvider>
    </SyncProvider>
  );
}

/** What the person should know about sync outside Ajustes. */
export const useSyncNotices = () => useContext(SyncNoticesContext);
export const useLostRecipes = () => useSyncNotices().lost;
