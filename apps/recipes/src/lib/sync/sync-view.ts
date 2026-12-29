import { es } from '@/i18n/es';
import type { GoogleEntryState } from '@/lib/sync/google-entry';
import type {
  CloudDeletionErrorKind,
  MembershipErrorKind,
  MembershipState,
} from '@/lib/sync/membership';
import { isOut, titleOfTooLarge } from '@/lib/sync/sync-problem';
import type { TooLarge } from '@/lib/sync/too-large';
import type { StorageStatus } from '@/store/device-storage';
import type { StopReason } from '@/sync/policy';
import type { AppSyncState } from '@/sync/sync-switch';

/** How the card shows the state of sync. */
export type SyncView = Readonly<{
  look: 'good' | 'working' | 'paused' | 'warning';
  title: string;
  detail?: string;
  /** What changes often, such as a count or a time. It is never read aloud by itself. */
  extra?: string;
  canRetry: boolean;
  /** For screen readers. Undefined if it is only a passing moment, which would repeat all day. */
  announcement?: string;
}>;

type Surroundings = Readonly<{
  storageStatus: StorageStatus;
  /** False only if there is surely no network. The connection may take a minute to notice it. */
  isOnline: boolean;
  isWeb: boolean;
  /** The text that made it stop, if that was it. */
  tooLarge?: TooLarge;
  /** This device can go back to the space where it was, so the way out is another one. */
  isMoving?: boolean;
  now?: number;
}>;

const LOCALE = 'es-MX';
const formatTime = (time: number) =>
  new Date(time).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
/** A wait may end after midnight. The day by its name stays true once it is that day. */
function formatNextTry(time: number, now: number): string {
  return new Date(time).toDateString() === new Date(now).toDateString()
    ? formatTime(time)
    : new Date(time).toLocaleString(LOCALE, {
        weekday: 'long',
        hour: 'numeric',
        minute: '2-digit',
      });
}
/** With the day, as a clock may have been days ahead. */
const formatDay = (time: number) =>
  new Date(time).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

const texts = es.sync.status;

function working(detail?: string): SyncView {
  const { title } = texts.working;
  return { look: 'working', title, detail, canRetry: false, announcement: undefined };
}

function view(
  look: SyncView['look'],
  { title, detail }: Readonly<{ title: string; detail?: string }>,
  { extra, canRetry = false }: Readonly<{ extra?: string; canRetry?: boolean }> = {},
): SyncView {
  const announcement = detail === undefined ? title : `${title}. ${detail}`;
  return { look, title, detail, extra, canRetry, announcement };
}

function viewOfSynced(
  state: Extract<AppSyncState, { status: 'synced' }>,
  storageStatus: StorageStatus,
): SyncView {
  if (state.hasProblem) {
    return view('warning', texts.problem);
  }
  if (state.recipesLeft > 0) {
    return working(texts.working.recipesLeft(state.recipesLeft));
  }
  if (state.isWorking) {
    return working();
  }
  if (state.heldUntil !== undefined) {
    return view('warning', texts.held, { extra: es.sync.heldUntil(formatDay(state.heldUntil)) });
  }
  return storageStatus === 'ok' ? view('good', texts.synced) : view('warning', texts.notKept);
}

type PlacedText = Readonly<{ browser: string; phone: string }>;
const forPlace = ({ browser, phone }: PlacedText, isWeb: boolean) => (isWeb ? browser : phone);

type Waiting = Extract<AppSyncState, { status: 'waiting' }>;
function textOfWait(
  reason: Exclude<Waiting['reason'], 'hidden'>,
  isOnline: boolean,
  isWeb: boolean,
) {
  if (reason === 'notLoaded') {
    return { title: texts.notLoaded.title, detail: forPlace(texts.notLoaded, isWeb) };
  }
  return reason === 'noConnection' && !isOnline ? texts.offline : texts.waiting[reason];
}

/** What stops a move for good. The usual texts say how to leave the space, not how to go back. */
const MOVE_ENDERS: ReadonlySet<StopReason> = new Set(['revoked', 'spaceDeleted', 'spaceFull']);

function textOfStop(
  reason: StopReason,
  isWeb: boolean,
  tooLarge: TooLarge | undefined,
  isMoving: boolean,
) {
  if (tooLarge !== undefined) {
    const { detail, deletedDetail, otherDetail } = es.sync.tooLarge;
    return {
      title: titleOfTooLarge(tooLarge),
      detail: tooLarge.kind === 'other' ? otherDetail : tooLarge.isDeleted ? deletedDetail : detail,
    };
  }
  if (isMoving && MOVE_ENDERS.has(reason)) {
    return { title: texts.stopped[reason].title, detail: es.sync.moving.stopped };
  }
  if (reason === 'tooManyConnections') {
    const text = texts.stopped.tooManyConnections;
    return { title: text.title, detail: forPlace(text, isWeb) };
  }
  return texts.stopped[reason];
}

/** Why creating or joining a space, or leaving it, failed. */
export function textOfSyncError(error: MembershipErrorKind, isWeb: boolean): string {
  const { errors } = es.sync;
  return error === 'storage' ? forPlace(errors.storage, isWeb) : errors[error];
}

/** Why getting in with Google didn't work, if so. None of these has changed anything on this device. */
export function textOfGoogleEntry(entry: GoogleEntryState, isWeb: boolean): string | undefined {
  const { problems, notLeft } = es.sync.googleDialog;
  switch (entry.status) {
    case 'idle':
      return entry.problem === undefined ? undefined : problems[entry.problem];
    case 'notLeft':
      return entry.reason === 'notSaved' ? notLeft : textOfSyncError(entry.reason, isWeb);
    case 'failed':
      return textOfSyncError(entry.error, isWeb);
    default:
      return undefined;
  }
}

/** Why there is no new code, and whether the one before is still good. */
export function textOfReplaceError(
  error: MembershipErrorKind,
  {
    codeMayBeOld,
    codeIsOld,
    hasNoCode = false,
    isWeb,
  }: Readonly<{
    codeMayBeOld: boolean;
    codeIsOld: boolean;
    /** This device had none before. */
    hasNoCode?: boolean;
    isWeb: boolean;
  }>,
): string {
  if (error === 'revoked') {
    return texts.stopped.revoked.detail;
  }
  const { inDoubt, isOld, unchanged, notReceived, noneMade } = es.sync.replaceDialog;
  if (error === 'code_in_doubt' && codeIsOld) {
    return isOld; // The server has answered: there is nothing to wait for.
  }
  const text = textOfSyncError(error, isWeb);
  if (error === 'code_in_doubt' || error === 'not_member') {
    return text; // It already says it all.
  }
  if (hasNoCode) {
    return `${text} ${error === 'offline' || error === 'unavailable' ? notReceived : noneMade}`;
  }
  if (codeIsOld) {
    return `${text} ${isOld}`;
  }
  return `${text} ${codeMayBeOld ? inDoubt : unchanged}`;
}

/** Why the data in the cloud may still be there. `notAsked`: there is no network, so nothing was asked. */
export type DeletionError = CloudDeletionErrorKind | 'notAsked';

export function textOfDeletionError(error: DeletionError, isWeb: boolean): string {
  const { notAsked, unknown, notFinished, revoked } = es.sync.deleteDialog.errors;
  switch (error) {
    case 'notAsked':
      return notAsked;
    case 'first_sync':
      return es.sync.deleteDialog.firstSync;
    case 'offline':
      return unknown;
    case 'unavailable':
      return notFinished;
    case 'revoked':
      return revoked;
    default:
      return textOfSyncError(error, isWeb);
  }
}

/** Where the recipes are, and what would be lost with this device's data. */
export function textOfStorage(
  membership: MembershipState,
  state: AppSyncState,
  isWeb: boolean,
): Readonly<{ where: string; loss: string }> {
  const { deviceStorage } = es;
  // Of a space that this device is out of, the cloud may have nothing any more.
  if (membership.status !== 'member' || isOut(state)) {
    return isWeb ? deviceStorage.browser : deviceStorage.phone;
  }
  const { where, loss, lossWithoutCode } = deviceStorage.synced[isWeb ? 'browser' : 'phone'];
  return { where, loss: membership.code === undefined ? lossWithoutCode : loss };
}

/** Why this device can't start to sync, if it can't: what it joins would be lost on closing. */
export function whyCannotStart(storageStatus: StorageStatus, isWeb: boolean): string | undefined {
  const { memoryOnly, refused } = es.sync.cannotStart;
  switch (storageStatus) {
    case 'ok':
    case 'saveFailed':
      return undefined;
    case 'memoryOnly':
      return memoryOnly;
    case 'refused':
      return forPlace(refused, isWeb);
  }
}

/** Never `good` unless everything is up to date, in the cloud and on this device. */
export function viewOfSync(
  state: AppSyncState,
  { storageStatus, isOnline, isWeb, tooLarge, isMoving = false, now = Date.now() }: Surroundings,
): SyncView {
  switch (state.status) {
    case 'off': // For an instant, before it starts.
    case 'connecting':
      return { ...view('working', texts.connecting), announcement: undefined };
    case 'firstSync': {
      const { title, detail, problem, notKept, progress } = texts.firstSync;
      if (storageStatus !== 'ok') {
        return view('warning', { title: notKept.title, detail: notKept[storageStatus] });
      }
      if (!isOnline) {
        return view('warning', texts.offline);
      }
      const extra = state.total === 0 ? undefined : progress(state.done, state.total);
      return state.hasProblem
        ? view('warning', { title, detail: problem }, { extra })
        : view('working', { title, detail }, { extra });
    }
    case 'synced':
      return isOnline ? viewOfSynced(state, storageStatus) : view('warning', texts.offline);
    case 'waiting': {
      if (state.reason === 'hidden') {
        return { ...view('paused', texts.waiting.hidden), announcement: undefined };
      }
      const extra =
        state.retryAt === undefined
          ? undefined
          : es.sync.nextTry(formatNextTry(state.retryAt, now));
      return view('warning', textOfWait(state.reason, isOnline, isWeb), { extra, canRetry: true });
    }
    case 'stopped':
      return view('warning', textOfStop(state.reason, isWeb, tooLarge, isMoving), {
        canRetry: !isOut(state),
      });
  }
}
