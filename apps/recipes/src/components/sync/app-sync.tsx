import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';

import { deviceStorage } from '@/lib/chef/device-storage';
import { createKept, type Kept } from '@/lib/sync/kept';
import {
  addLostRecipes,
  type LostRecipeNow,
  lostRecipesNow,
  NONE_LOST,
  parseLostRecipes,
} from '@/lib/sync/lost-recipes-text';
import type { MembershipState, MembershipStore } from '@/lib/sync/membership';
import { membershipStorage } from '@/lib/sync/membership-storage';
import {
  addDismissed,
  type CodeState,
  delayOf,
  isDismissed,
  isOfOneTab,
  isOut,
  isUpToDate,
  NONE_DISMISSED,
  parseDismissed,
  problemOfCode,
  problemOfMove,
  seeSync,
  stillDismissed,
  type SyncProblem,
  withGoogleAgain,
} from '@/lib/sync/sync-problem';
import { findTooLarge, type TooLarge } from '@/lib/sync/too-large';
import { useDeletedRecipes, useRecipes } from '@/store/hooks';
import { useAppStore } from '@/store/store-provider';
import { SyncProvider, useSync } from '@/sync/sync-provider';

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
  lost: Readonly<{
    /** The recipes with changes that another device deleted, until dismissed or back here. */
    recipes: readonly LostRecipeNow[];
    dismiss: () => void;
    /** For one that the person deletes here: whatever others did before is no news. */
    forget: (id: string) => void;
  }>;
  /** Why sync needs the person, once it has lasted a while and until dismissed. */
  problem?: SyncProblem;
  dismissProblem: () => void;
  /** The text that made sync stop, if that was it. At once, also if the notice was dismissed. */
  tooLarge?: TooLarge;
}>;

const SyncNoticesContext = createContext<SyncNotices>({
  lost: { recipes: NONE_LOST, dismiss: () => undefined, forget: () => undefined },
  dismissProblem: () => undefined,
});

const noWatch = () => () => undefined;

/** Reads nothing on a device that isn't in a space. */
function useKept<Value>(kept: Kept<Value>, empty: Value, id?: string): Value {
  const getState = () => (id === undefined ? empty : kept.getState(id));
  return useSyncExternalStore(id === undefined ? noWatch : kept.watch, getState, getState);
}

/** The same problem, once it has lasted a while. `askedAt`: see `delayOf`. */
function useLasting(problem?: SyncProblem, askedAt?: number): SyncProblem | undefined {
  const [lasting, setLasting] = useState<SyncProblem>();
  useEffect(() => {
    if (problem === undefined) {
      return undefined;
    }
    const timer = setTimeout(() => setLasting(problem), delayOf(problem, askedAt));
    return () => {
      clearTimeout(timer);
      setLasting(undefined); // The same object may come back later, and has to last again.
    };
  }, [problem, askedAt]);
  return lasting === problem ? problem : undefined;
}

/** Without `code`, this device isn't in a space. */
type SyncNoticesProviderProps = Readonly<
  PropsWithChildren<{ membershipId?: string; code?: CodeState }>
>;

function SyncNoticesProvider({ membershipId, code, children }: SyncNoticesProviderProps) {
  const store = useAppStore();
  const { state } = useSync();
  const find = () => findTooLarge(store);
  const [seen, setSeen] = useState(() => ({ membershipId, ...seeSync(state, find) }));
  const isSamePlace = seen.membershipId === membershipId;
  if (!isSamePlace || seen.state !== state) {
    setSeen({ membershipId, ...seeSync(state, find, isSamePlace ? seen : undefined) });
  }
  const { tooLarge, dismissedHere } = seen;
  const kept = useKept(keptLost, NONE_LOST, membershipId);
  const recipes = lostRecipesNow(kept, useRecipes(), useDeletedRecipes());
  const dismissed = useKept(keptDismissed, NONE_DISMISSED, membershipId);
  // The same object while it is about the same move, as `useLasting` needs.
  const [moved, setMoved] = useState(() => problemOfMove(code));
  const movedNow = problemOfMove(code);
  if (movedNow?.key !== moved?.key) {
    setMoved(movedNow);
  }
  // A removed device can't ask for a new code, nor take its place anywhere.
  const lasting = [
    useLasting(seen.problem),
    useLasting(isOut(state) ? undefined : problemOfCode(code), code?.askedAt),
    useLasting(isOut(state) ? undefined : moved),
  ];
  const problem =
    membershipId === undefined
      ? undefined
      : lasting.find(
          (one) => one !== undefined && !isDismissed([...dismissed, ...dismissedHere], one),
        );

  useEffect(() => {
    if (membershipId !== undefined) {
      keptDismissed.update(membershipId, (before) => stillDismissed(before, state, code));
    }
  }, [membershipId, state, code]);

  // Only when this tab hears it: later it may be old news.
  const isWithGoogle = code?.google === 'this_device';
  useEffect(() => {
    if (membershipId !== undefined && isWithGoogle) {
      keptDismissed.update(membershipId, withGoogleAgain);
    }
  }, [membershipId, isWithGoogle]);

  function dismissLost() {
    if (membershipId !== undefined) {
      keptLost.update(membershipId, () => NONE_LOST);
    }
  }

  function forgetLost(id: string) {
    if (membershipId !== undefined) {
      keptLost.update(membershipId, (before) =>
        before.some((recipe) => recipe.id === id)
          ? before.filter((recipe) => recipe.id !== id)
          : before,
      );
    }
  }

  function dismissProblem() {
    if (problem === undefined || membershipId === undefined) {
      return;
    }
    if (isOfOneTab(problem)) {
      setSeen((now) => ({ ...now, dismissedHere: addDismissed(now.dismissedHere, problem) }));
    } else {
      keptDismissed.update(membershipId, (before) => addDismissed(before, problem));
    }
  }

  const lost = { recipes, dismiss: dismissLost, forget: forgetLost };
  const notices = { lost, problem, dismissProblem, tooLarge };
  return <SyncNoticesContext value={notices}>{children}</SyncNoticesContext>;
}

type CheckProps = Readonly<{ membership: MembershipStore; current: MembershipState }>;

/** Settles a code in doubt while connected, instead of waiting for the next connection. */
function CodeCheck({ membership, current }: CheckProps) {
  const { status } = useSync().state;
  const isConnected = status === 'synced' || status === 'firstSync';
  useEffect(
    () =>
      isConnected && current.status === 'member' && current.codeMayBeOld
        ? membership.settleDoubt()
        : undefined,
    [membership, current, isConnected],
  );
  return null;
}

/** Ends a move to another space once this device is up to date there. Until then it can go back. */
function MoveCheck({ membership, current }: CheckProps) {
  const isDone = isUpToDate(useSync().state);
  const movingId = current.status === 'member' && current.isMoving ? current.id : undefined;
  useEffect(() => {
    // The state may still be that of the space before. `finishMove` asks for the first sync's mark.
    if (isDone && movingId !== undefined) {
      membership.finishMove(movingId);
    }
  }, [membership, movingId, isDone]);
  return null;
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
  const membershipId = state.status === 'member' ? state.id : undefined;
  return (
    <SyncProvider
      access={state.status === 'member' ? state.access : undefined}
      onRecipesLost={(added) => {
        if (membershipId !== undefined) {
          keptLost.update(membershipId, (before) => addLostRecipes(before, added));
        }
      }}
    >
      <CodeCheck membership={membership} current={state} />
      <MoveCheck membership={membership} current={state} />
      <SyncNoticesProvider
        membershipId={membershipId}
        code={state.status === 'member' ? state : undefined}
      >
        {children}
      </SyncNoticesProvider>
    </SyncProvider>
  );
}

/** What the person should know about sync outside Ajustes. */
export const useSyncNotices = () => useContext(SyncNoticesContext);
export const useLostRecipes = () => useSyncNotices().lost;
