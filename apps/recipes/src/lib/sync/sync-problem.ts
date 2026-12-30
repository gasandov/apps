import { es } from '@/i18n/es';
import type { AppSyncState } from '@/sync/sync-switch';

import { quoteTitle } from './lost-recipes-text';
import { type MembershipState, msUntilSettled } from './membership';
import type { TooLarge } from './too-large';

/**
 * Why sync needs the person, for the notice outside Ajustes. Nothing that passes by itself is here,
 * nor the mock recipes of development: the card in Ajustes says those.
 *
 * Each is about what the space refused after it let the device in (`content`), about the whole
 * device, or only about one tab, while another one may sync well. Those about the code have nothing
 * to do with the connection: see `codeMayBeOld` in `MembershipState`. Nor has `spaceMoved`: sync works,
 * but without the devices that moved.
 */
const KINDS = {
  spaceFull: 'content',
  partTooLarge: 'content',
  longText: 'content',
  invalid: 'device',
  revoked: 'device',
  spaceDeleted: 'device',
  wrongClock: 'device',
  tooManyConnections: 'tab',
  notLoaded: 'tab',
  codeInDoubt: 'code',
  codeOld: 'code',
  noWayBack: 'code',
  spaceMoved: 'move',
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

/** What is known of the code, from `MembershipState`. */
export type CodeState = Pick<
  Extract<MembershipState, { status: 'member' }>,
  'code' | 'codeMayBeOld' | 'codeIsOld' | 'askedAt' | 'google' | 'spaceMovedAt'
>;

/**
 * Why nothing that this device has opens its space again, if so: it has no code, and the server said
 * that the space has no Google account, or one that this device didn't get in with.
 */
export const whyNoWayBack = ({
  code,
  google,
}: Pick<CodeState, 'code' | 'google'>): 'none' | 'other_device' | undefined =>
  code === undefined && google !== 'this_device' ? google : undefined;

/** `askedAt` only matters to the code: until that request ends, the person can only wait. */
export function delayOf({ kind }: SyncProblem, askedAt?: number): number {
  switch (kind) {
    case 'notLoaded':
      return NOT_LOADED_DELAY_MS;
    case 'codeInDoubt':
      return msUntilSettled(askedAt) + DELAY_MS;
    case 'codeOld':
      return msUntilSettled(askedAt); // Then at once: the server said so.
    default:
      return DELAY_MS;
  }
}

/** Whether the server said that this device has no place in the space any more. It can only leave. */
export const isOut = (state: AppSyncState): boolean =>
  state.status === 'stopped' && (state.reason === 'revoked' || state.reason === 'spaceDeleted');

const problem = (kind: SyncProblem['kind']): SyncProblem => ({ kind, key: kind });

/** Without a code that works, losing this device could mean losing the recipes in the cloud. */
export const CODE_IN_DOUBT = problem('codeInDoubt');
export const CODE_OLD = problem('codeOld');
export const NO_WAY_BACK = problem('noWayBack');

export function problemOfCode(code?: CodeState): SyncProblem | undefined {
  if (code !== undefined && whyNoWayBack(code) !== undefined) {
    return NO_WAY_BACK;
  }
  if (code === undefined || !code.codeMayBeOld) {
    return undefined;
  }
  return code.codeIsOld ? CODE_OLD : CODE_IN_DOUBT;
}

/** Another device left for the space of a Google account. A notice for each time that one does. */
export const problemOfMove = (code?: CodeState): SyncProblem | undefined =>
  code?.spaceMovedAt === undefined
    ? undefined
    : { kind: 'spaceMoved', key: `spaceMoved:${code.spaceMovedAt}` };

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

/** Whether all that this device had to send and receive is done, but for changes that must wait. */
export const isUpToDate = (state: AppSyncState): boolean =>
  state.status === 'synced' && !state.isWorking && !state.hasProblem && state.recipesLeft === 0;

/**
 * Whether the server still gives the photos of the space. Also if its recipes no longer fit, as whoever
 * leaves it for that needs its photos first.
 */
export const mayGetPhotos = (state: AppSyncState): boolean =>
  state.status === 'synced' ||
  (state.status === 'stopped' && (state.reason === 'spaceFull' || state.reason === 'partTooLarge'));

/** More than there can be at once, unless recipes with long texts keep coming. */
const MAX_DISMISSED = 20;

/** The keys of the problems whose notice was dismissed. */
export type Dismissed = readonly string[];
export const NONE_DISMISSED: Dismissed = [];

export function addDismissed(before: Dismissed, { key }: SyncProblem): Dismissed {
  return before.includes(key) ? before : [...before, key].slice(-MAX_DISMISSED);
}

/**
 * Dismissing a doubt says nothing of a code that the server then says is old. The other way round,
 * after opening the app again there is only a doubt until the server says it again.
 */
export function isDismissed(dismissed: Dismissed, { key }: SyncProblem): boolean {
  return dismissed.includes(key) || (key === CODE_IN_DOUBT.key && dismissed.includes(CODE_OLD.key));
}

export function parseDismissed(saved: unknown): Dismissed {
  return Array.isArray(saved)
    ? saved.filter((key) => typeof key === 'string').slice(-MAX_DISMISSED)
    : NONE_DISMISSED;
}

/**
 * Without the ones that are solved, whose notice may show again if they come back. Only a finished
 * exchange solves everything. A space that refuses what it gets has let the device in, so
 * nothing was wrong with the connection. Only a new code, or asking for one that is then in doubt
 * too, ends what was dismissed about the code before.
 */
export function stillDismissed(
  before: Dismissed,
  state: AppSyncState,
  code?: CodeState,
): Dismissed {
  const isDone = state.status === 'synced' && !state.isWorking && !state.hasProblem;
  const isLetIn =
    state.status === 'stopped' && (state.reason === 'spaceFull' || state.reason === 'partTooLarge');
  const isConnection = (key: string) =>
    Object.entries(KINDS).some(([kind, about]) => kind === key && about !== 'content');
  const kindOfCode = problemOfCode(code)?.kind;
  const isCodeSolved =
    (kindOfCode !== 'codeInDoubt' && kindOfCode !== 'codeOld') ||
    (kindOfCode === 'codeInDoubt' && msUntilSettled(code?.askedAt) > 0);
  const isSolved = (key: string) => {
    // Not by what this tab knows of Google, which may be older than what another one dismissed.
    if (key === NO_WAY_BACK.key) return code?.code !== undefined;
    if (key.startsWith('spaceMoved:')) return false; // The next one has another key.
    if (key === CODE_IN_DOUBT.key || key === CODE_OLD.key) return isCodeSolved;
    return isDone || (isLetIn && isConnection(key));
  };
  const left = before.filter((key) => !isSolved(key));
  return left.length === before.length ? before : left.length === 0 ? NONE_DISMISSED : left;
}

/** For when the server has just said that this device gets in with Google. */
export function withGoogleAgain(before: Dismissed): Dismissed {
  return before.includes(NO_WAY_BACK.key)
    ? before.filter((key) => key !== NO_WAY_BACK.key)
    : before;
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
        message:
          tooLarge?.kind === 'recipe' && tooLarge.isDeleted
            ? notices.longTextDeleted
            : notices.longText,
      };
    case 'wrongClock':
      return { title: status.waiting.wrongClock.title, message: notices.wrongClock };
    case 'notLoaded': {
      const { browser, phone } = notices.notLoaded;
      return { title: status.notLoaded.title, message: isWeb ? browser : phone };
    }
    case 'codeInDoubt':
    case 'codeOld':
    case 'noWayBack':
      return notices[kind];
    case 'spaceMoved': {
      const { title, browser, phone } = notices.spaceMoved;
      return { title, message: isWeb ? browser : phone };
    }
    case 'revoked':
    case 'spaceDeleted':
    case 'spaceFull':
    case 'partTooLarge':
    case 'tooManyConnections':
    case 'invalid':
      return { title: status.stopped[kind].title, message: notices[kind] };
  }
}
