import { es } from '@/i18n/es';
import type { AppSyncState } from '@/sync/sync-switch';

import { quoteTitle } from './lost-recipes-text';
import type { TooLarge } from './too-large';

/**
 * Why sync needs the person, for the notice outside Ajustes. Nothing that passes by itself is here,
 * nor the mock recipes of development: the card in Ajustes says those.
 *
 * Each is about what the space refused after it let the device in (`content`), about the whole
 * device, or only about one tab, while another one may sync well. The one about the code has nothing
 * to do with the connection: see `codeMayBeOld` in `MembershipState`.
 */
const KINDS = {
  spaceFull: 'content',
  partTooLarge: 'content',
  longText: 'content',
  invalid: 'device',
  revoked: 'device',
  wrongClock: 'device',
  tooManyConnections: 'tab',
  notLoaded: 'tab',
  codeInDoubt: 'code',
} as const;

export type SyncProblem = Readonly<{
  kind: keyof typeof KINDS;
  tooLarge?: TooLarge;
  /** The same for the same problem, also after opening the app again. */
  key: string;
}>;

/** How long a problem lasts before it is worth a notice. */
const DELAY_MS = 5_000;
/** The sync code is loaded again after 30 seconds, and a second failure is no accident. */
const NOT_LOADED_DELAY_MS = 40_000;
export const delayOf = ({ kind }: SyncProblem) =>
  kind === 'notLoaded' ? NOT_LOADED_DELAY_MS : DELAY_MS;

const problem = (kind: SyncProblem['kind']): SyncProblem => ({ kind, key: kind });

/** Without a code that works, losing this device could mean losing the recipes in the cloud. */
export const CODE_IN_DOUBT = problem('codeInDoubt');

function problemOf(state: AppSyncState, tooLarge: TooLarge | undefined): SyncProblem | undefined {
  if (state.status === 'waiting') {
    return state.reason === 'wrongClock' || state.reason === 'notLoaded'
      ? problem(state.reason)
      : undefined;
  }
  if (state.status !== 'stopped' || state.reason === 'mockRecipes') {
    return undefined;
  }
  if (tooLarge === undefined) {
    return problem(state.reason);
  }
  const id = tooLarge.kind === 'recipe' ? tooLarge.id : '';
  return { kind: 'longText', tooLarge, key: `longText:${id}` };
}

/**
 * The problem now. It is the same object while it goes on, also while another try is being made, so
 * its notice neither blinks nor is read aloud each time.
 */
export function nextProblem(
  before: SyncProblem | undefined,
  state: AppSyncState,
  tooLarge: TooLarge | undefined,
): SyncProblem | undefined {
  const isTrying =
    state.status === 'connecting' || (state.status === 'waiting' && state.reason === 'hidden');
  const now = isTrying ? before : problemOf(state, tooLarge);
  return now?.key === before?.key ? before : now;
}

/** Its dismissal is only for this tab, while it is open, and the others neither see it nor end it. */
export const isOfOneTab = ({ kind }: SyncProblem) => KINDS[kind] === 'tab';

/** More than there can be at once, unless recipes with long texts keep coming. */
const MAX_DISMISSED = 20;

/** The keys of the problems whose notice was dismissed. */
export type Dismissed = readonly string[];
export const NONE_DISMISSED: Dismissed = [];

export function addDismissed(before: Dismissed, { key }: SyncProblem): Dismissed {
  return before.includes(key) ? before : [...before, key].slice(-MAX_DISMISSED);
}

export function parseDismissed(saved: unknown): Dismissed {
  return Array.isArray(saved)
    ? saved.filter((key) => typeof key === 'string').slice(-MAX_DISMISSED)
    : NONE_DISMISSED;
}

/**
 * Without the ones that are solved, whose notice may show again if they come back. Only a finished
 * exchange solves everything. A space that refuses what it gets has let the device in, so
 * nothing was wrong with the connection. Only a new code settles a doubt about the code.
 */
export function stillDismissed(
  before: Dismissed,
  state: AppSyncState,
  codeMayBeOld = false,
): Dismissed {
  const isDone = state.status === 'synced' && !state.isWorking && !state.hasProblem;
  const isLetIn =
    state.status === 'stopped' && (state.reason === 'spaceFull' || state.reason === 'partTooLarge');
  const isConnection = (key: string) =>
    Object.entries(KINDS).some(([kind, about]) => kind === key && about !== 'content');
  const isSolved = (key: string) =>
    key === CODE_IN_DOUBT.key ? !codeMayBeOld : isDone || (isLetIn && isConnection(key));
  const left = before.filter((key) => !isSolved(key));
  return left.length === before.length ? before : left.length === 0 ? NONE_DISMISSED : left;
}

/** What this tab knows of the problems, from one state of the connection to the next. */
export type SeenSync = Readonly<{
  state: AppSyncState;
  problem?: SyncProblem;
  /** The text that made sync stop, if that was it. */
  tooLarge?: TooLarge;
  /** The dismissed problems that are only of this tab. */
  dismissedHere: Dismissed;
}>;

const NOTHING_SEEN: SeenSync = { state: { status: 'off' }, dismissedHere: NONE_DISMISSED };

/** `find` goes through all the recipes, so it is only called when the space refused something. */
export function seeSync(
  state: AppSyncState,
  find: () => TooLarge | undefined,
  before = NOTHING_SEEN,
): SeenSync {
  const isRefused =
    state.status === 'stopped' && (state.reason === 'spaceFull' || state.reason === 'partTooLarge');
  const tooLarge = isRefused ? find() : undefined;
  return {
    state,
    tooLarge,
    problem: nextProblem(before.problem, state, tooLarge),
    dismissedHere:
      state.status === 'off' ? NONE_DISMISSED : stillDismissed(before.dismissedHere, state),
  };
}

/** The text that is too long, by the name of its recipe. */
export function titleOfTooLarge(tooLarge: TooLarge): string {
  const { recipe, other } = es.sync.tooLarge;
  return tooLarge.kind === 'recipe' ? recipe(quoteTitle(tooLarge.title)) : other;
}

export function textOfProblem(
  { kind, tooLarge }: SyncProblem,
  isWeb: boolean,
): Readonly<{ title: string; message: string }> {
  const { notices, status } = es.sync;
  switch (kind) {
    case 'longText':
      return {
        title: tooLarge === undefined ? es.sync.tooLarge.other : titleOfTooLarge(tooLarge),
        message: notices.longText,
      };
    case 'wrongClock':
      return { title: status.waiting.wrongClock.title, message: notices.wrongClock };
    case 'notLoaded': {
      const { browser, phone } = notices.notLoaded;
      return { title: status.notLoaded.title, message: isWeb ? browser : phone };
    }
    case 'codeInDoubt':
      return notices.codeInDoubt;
    case 'revoked':
    case 'spaceFull':
    case 'partTooLarge':
    case 'tooManyConnections':
    case 'invalid':
      return { title: status.stopped[kind].title, message: notices[kind] };
  }
}
