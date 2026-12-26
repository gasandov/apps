import { es } from '@/i18n/es';
import type { StorageStatus } from '@/store/device-storage';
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
  announcement: string | undefined;
}>;

type Surroundings = Readonly<{
  storageStatus: StorageStatus;
  /** False only if there is surely no network. The connection may take a minute to notice it. */
  isOnline: boolean;
  isWeb: boolean;
}>;

const LOCALE = 'es-MX';
const formatTime = (time: number) =>
  new Date(time).toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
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

/** Never `good` unless everything is up to date, in the cloud and on this device. */
export function viewOfSync(
  state: AppSyncState,
  { storageStatus, isOnline, isWeb }: Surroundings,
): SyncView {
  switch (state.status) {
    case 'off': // For an instant, before it starts.
    case 'connecting':
      return { ...view('working', texts.connecting), announcement: undefined };
    case 'firstSync': {
      const { title, detail, problem, progress } = texts.firstSync;
      const extra = state.total === 0 ? undefined : progress(state.done, state.total);
      return state.hasProblem
        ? view('warning', { title, detail: problem }, { extra })
        : view('working', { title, detail }, { extra });
    }
    case 'synced':
      return isOnline
        ? viewOfSynced(state, storageStatus)
        : view('warning', texts.waiting.noConnection);
    case 'waiting': {
      if (state.reason === 'hidden') {
        return { ...view('paused', texts.waiting.hidden), announcement: undefined };
      }
      const { notLoaded, waiting } = texts;
      const text =
        state.reason === 'notLoaded'
          ? { title: notLoaded.title, detail: isWeb ? notLoaded.browser : notLoaded.phone }
          : waiting[state.reason];
      const extra =
        state.retryAt === undefined ? undefined : es.sync.nextTry(formatTime(state.retryAt));
      return view('warning', text, { extra, canRetry: true });
    }
    case 'stopped':
      return view('warning', texts.stopped[state.reason], { canRetry: state.reason !== 'revoked' });
  }
}
