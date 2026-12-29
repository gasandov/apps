import { es } from '@/i18n/es';
import { withTimeLimit } from '@/lib/time-limit';
import { toIsoDate } from '@/lib/week';
import type { AppStore } from '@/store/create-store';

import type { RestoreOptions } from './apply-restore';
import type { BackupTarget, FinishedBackup, PickedFile } from './backup-file';
import type { BackupProblem } from './backup-json';
import type * as BackupTools from './backup-tools';
import type { BackupFileProblem, OpenBackup } from './read-backup';
import type { RestoreCounts } from './restore-summary';
import type { WrittenBackup } from './write-backup';

/** Whole percents, from 0 to 100. */
type Progress = Readonly<{ percent: number }>;

export type ChoosingProblem = BackupFileProblem | 'notLoaded' | 'notOpened';

export type ReadySummary = Readonly<{
  step: 'summary';
  /** When the backup was made. */
  createdAt: number;
  counts: RestoreCounts;
  hasChanges: boolean;
  reachesOtherDevices: boolean;
  problems: readonly BackupProblem[];
  isCut: boolean;
  /** It was tried, and nothing changed. It can be tried again. */
  hasFailed: boolean;
}>;

/** Where making or restoring a backup is. Each step is one content of the dialog. */
export type BackupState =
  | Readonly<{ step: 'closed' }>
  | (Readonly<{ step: 'making' | 'reading' | 'restoring' }> & Progress)
  | Readonly<{
      step: 'made';
      written: WrittenBackup;
      fileName: string;
      /** `shared` doesn't mean saved: neither phones nor browsers tell. */
      sharing: 'notYet' | 'pending' | 'shared' | 'failed';
      /** Once it worked, however the next times end. */
      wasShared: boolean;
      /** The person wants to close before that, which loses the backup. */
      asksToClose: boolean;
      /** Photos that are only a link to a website, so the file doesn't have them. */
      linkedPhotos: number;
      /** Some recipe has no photo here. It may have one on the device that it came from. */
      lacksPhotos: boolean;
    }>
  | Readonly<{ step: 'notMade'; problem: 'notLoaded' | 'failed' }>
  /** `isOpening`: the picker is open, or the phone is bringing the file. Never set on web. */
  | Readonly<{ step: 'choosing'; problem?: ChoosingProblem; isOpening?: boolean }>
  | ReadySummary
  | Readonly<{
      step: 'restored';
      /** False if the recipes are in the app but could not be saved. */
      isSaved: boolean;
      counts: RestoreCounts;
      problems: readonly BackupProblem[];
    }>;

/** The recipes of this device and what saves them. */
export type BackupDevice = Pick<RestoreOptions, 'store' | 'storage'>;

export type BackupJobOptions = Readonly<{
  loadTools: () => Promise<typeof BackupTools>;
  createTarget: (name: string) => BackupTarget;
  pickFile: () => Promise<PickedFile | undefined>;
  /** Those of `photo-storage`. */
  photos: Pick<RestoreOptions, 'restorePhoto' | 'removePhoto'> &
    Readonly<{ readPhoto: (uri: string) => Promise<Uint8Array<ArrayBuffer> | undefined> }>;
  /**
   * Web downloads the backup by itself. Phones wait for a press, as their sheet can't
   * open over a dialog that is still appearing, nor with the app in the background.
   */
  isWeb: boolean;
  /** The space that this device is in now, whose photos may not all be here. */
  getSpaceId?: () => string | undefined;
  now?: () => number;
}>;

export type BackupJob = Readonly<{
  /** The same object until something changes. */
  getState: () => BackupState;
  /** Loads the code now, for when there may be no other chance: see `BackupSection`. */
  prepare: () => void;
  watch: (watcher: () => void) => () => void;
  make: (store: AppStore) => Promise<void>;
  /** Saves or sends the backup that was made, as many times as needed. */
  share: () => Promise<void>;
  startRestore: () => void;
  /** Call it right after a press, or browsers won't open the picker. */
  pick: (device: BackupDevice) => Promise<void>;
  /** The person accepted the summary. */
  restore: () => Promise<void>;
  /**
   * Closes the dialog and cancels what is running, except a restore, which goes on. With
   * a backup that was never shared, it asks first, and calling it again goes back to it.
   */
  close: () => void;
  /** Closes also with a backup that was never shared. */
  closeAnyway: () => void;
}>;

type OpenedFile = Readonly<{
  tools: typeof BackupTools;
  device: BackupDevice;
  file: PickedFile;
  backup: OpenBackup;
}>;

/** Thrown on purpose, so that what is reading or writing ends. */
function stopIfAborted({ aborted }: AbortSignal) {
  if (aborted) {
    throw new Error('Cancelled');
  }
}

/** How long the code may take to load. */
const LOAD_LIMIT_MS = 30_000;

const whenAborted = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) =>
    signal.addEventListener('abort', () => reject(new Error('Cancelled'))),
  );

/** The hour as "1432", so that two backups of one day aren't taken for the same one. */
const hourOf = (date: Date) =>
  [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, '0')).join('');

/** Never 100: something is always left after the last piece. */
const percentOf = (done: number, total: number) =>
  Math.min(99, Math.floor((100 * done) / Math.max(1, total)));

/** For what comes after the important part, such as tidying up a file. */
function quietly(action: () => void) {
  try {
    action();
  } catch {
    // Nothing that the person can do about it.
  }
}

/**
 * Makes and restores backups, one thing at a time. It lives outside the screen, so
 * leaving it stops nothing, and the result is there on coming back.
 */
export function createBackupJob({
  loadTools,
  createTarget,
  pickFile,
  photos,
  isWeb,
  getSpaceId = () => undefined,
  now = Date.now,
}: BackupJobOptions): BackupJob {
  const watchers = new Set<() => void>();
  let state: BackupState = { step: 'closed' };
  let running = new AbortController();
  let last: Promise<unknown> = Promise.resolve();
  let loaded: typeof BackupTools | undefined;
  let finished: FinishedBackup | undefined;
  let opened: OpenedFile | undefined;

  function setState(next: BackupState) {
    state = next;
    [...watchers].forEach((watcher) => watcher());
  }

  async function load() {
    loaded ??= await loadTools();
    return loaded;
  }

  /** Undefined if they can't be loaded. It stops waiting as soon as it is cancelled. */
  const waitForTools = (signal: AbortSignal) =>
    withTimeLimit(LOAD_LIMIT_MS, () => Promise.race([load(), whenAborted(signal)])).catch(
      () => undefined,
    );

  /**
   * Runs `work`, which ends with the next step. If it was cancelled, that is ignored.
   * `work` waits for `previous` before it touches a file, as what was cancelled may still
   * be using it, but not to load the code, which may never end.
   */
  function run(
    step: 'making' | 'reading' | 'restoring',
    work: (
      signal: AbortSignal,
      showProgress: (percent: number) => void,
      previous: Promise<unknown>,
    ) => Promise<BackupState>,
    ifItThrows: BackupState,
  ): Promise<void> {
    const { signal } = (running = new AbortController());
    const previous = last;
    let shown = 0;
    setState({ step, percent: shown });
    const showProgress = (percent: number) => {
      if (percent > shown && !signal.aborted) {
        shown = percent;
        setState({ step, percent });
      }
    };
    const ending = (async () => {
      const next = await work(signal, showProgress, previous).catch(() => ifItThrows);
      if (!signal.aborted) {
        setState(next);
      }
    })();
    // Both, as one that was cancelled may end before the one that it was waiting for.
    last = Promise.all([previous, ending]);
    return ending;
  }

  async function share() {
    const file = finished;
    if (file === undefined || state.step !== 'made' || state.sharing === 'pending') {
      return;
    }
    const made = { ...state, asksToClose: false };
    setState({ ...made, sharing: 'pending' });
    const sharing = await file.share().then(
      () => 'shared' as const,
      () => 'failed' as const,
    );
    if (file === finished) {
      setState({ ...made, sharing, wasShared: made.wasShared || sharing === 'shared' });
    }
  }

  async function make(store: AppStore) {
    if (state.step !== 'closed' && state.step !== 'notMade') {
      return;
    }
    await run(
      'making',
      async (signal, showProgress, previous) => {
        const tools = await waitForTools(signal);
        if (tools === undefined) {
          return { step: 'notMade', problem: 'notLoaded' };
        }
        await previous;
        stopIfAborted(signal);
        const time = now();
        const { data, photos: toPack } = tools.collectBackup(store, time);
        const total = toPack.length;
        let read = 0;
        const fileName = es.backup.fileName(toIsoDate(new Date(time)), hourOf(new Date(time)));
        const target = createTarget(fileName);
        try {
          const written = await tools.writeBackup({
            store,
            spaceId: getSpaceId(),
            async readPhoto(uri) {
              stopIfAborted(signal); // Counts as one photo less, but the next write stops it all.
              showProgress(percentOf(read++, total));
              return photos.readPhoto(uri);
            },
            write(bytes) {
              stopIfAborted(signal);
              return target.write(bytes);
            },
            now: () => time,
          });
          const file = await target.finish();
          stopIfAborted(signal);
          finished = file;
          return {
            step: 'made',
            written,
            fileName,
            sharing: 'notYet',
            wasShared: false,
            asksToClose: false,
            linkedPhotos: data.recipes.filter(({ photoUrl }) => photoUrl !== undefined).length,
            lacksPhotos: data.recipes.some(
              ({ photo, photoUrl }) => photo === undefined && photoUrl === undefined,
            ),
          };
        } catch (error) {
          quietly(target.cancel);
          throw error;
        }
      },
      { step: 'notMade', problem: 'failed' },
    );
    if (isWeb) {
      await share();
    }
  }

  const read = (device: BackupDevice, file: PickedFile) =>
    run(
      'reading',
      async (signal, showProgress, previous) => {
        let isKept = false;
        try {
          const tools = await waitForTools(signal);
          if (tools === undefined) {
            return { step: 'choosing', problem: 'notLoaded' };
          }
          await previous;
          let bytesRead = 0;
          const reading = await tools.readBackup({
            size: file.size,
            read(start, length) {
              stopIfAborted(signal);
              bytesRead += length;
              showProgress(percentOf(bytesRead, file.size));
              return file.read(start, length);
            },
          });
          stopIfAborted(signal); // Reading never rejects: it would look like a damaged file.
          if (!reading.ok) {
            return { step: 'choosing', problem: reading.problem };
          }
          const { backup } = reading;
          const summary = summaryOf({ tools, device, file, backup });
          opened = { tools, device, file, backup };
          isKept = true;
          return summary;
        } finally {
          if (!isKept) {
            quietly(file.close);
          }
        }
      },
      { step: 'choosing', problem: 'damaged' },
    );

  function summaryOf({ tools, device: { store }, backup }: OpenedFile): ReadySummary {
    const { data, problems, isCut } = backup;
    return {
      step: 'summary',
      createdAt: data.createdAt,
      ...tools.summarizeRestore(store, tools.planRestore(store, data, getSpaceId()), data, now()),
      problems,
      isCut,
      hasFailed: false,
    };
  }

  async function restore() {
    if (state.step !== 'summary' || !state.hasChanges || opened === undefined) {
      return;
    }
    const summary = state;
    const { tools, device, file, backup } = opened;
    await run(
      'restoring',
      async (_signal, showProgress, previous) => {
        await previous;
        let done = 0;
        const result = await tools.applyRestore({
          ...device,
          backup: {
            ...backup,
            loadPhoto(path) {
              showProgress(percentOf(done++, summary.counts.photos));
              return backup.loadPhoto(path);
            },
          },
          restorePhoto: photos.restorePhoto,
          removePhoto: photos.removePhoto,
          spaceId: getSpaceId(),
          now,
        });
        if (result.status === 'failed') {
          return { ...summary, hasFailed: true };
        }
        opened = undefined;
        quietly(file.close);
        let { counts } = summary;
        quietly(() => {
          // The recipes are in the app by now, so nothing here may look like a failure.
          ({ counts } = tools.summarizeRestore(device.store, result.plan, backup.data, now()));
        });
        const lostPhotos = result.problems.filter(({ kind }) => kind === 'photo').length;
        return {
          step: 'restored',
          isSaved: result.status === 'done',
          counts: {
            ...counts,
            photos: Math.max(0, counts.photos - lostPhotos),
            favorites: summary.counts.favorites, // They are already marked by now.
          },
          problems: [...summary.problems, ...result.problems],
        };
      },
      { ...summary, hasFailed: true },
    );
  }

  function closeAnyway() {
    if (state.step === 'closed' || state.step === 'restoring') {
      return;
    }
    running.abort();
    finished = undefined;
    const file = opened?.file;
    opened = undefined;
    if (file !== undefined) {
      quietly(file.close);
    }
    setState({ step: 'closed' });
  }

  return {
    getState: () => state,
    prepare: () => void load().catch(() => undefined), // It is tried again when it is needed.
    watch(watcher) {
      watchers.add(watcher);
      return () => watchers.delete(watcher);
    },
    make,
    share,
    startRestore() {
      if (state.step === 'closed') {
        setState({ step: 'choosing' });
      }
    },
    async pick(device) {
      if (state.step !== 'choosing' || state.isOpening === true) {
        return;
      }
      if (!isWeb) {
        // Not on web: a few browsers never tell that their picker was closed.
        setState({ step: 'choosing', isOpening: true });
      }
      const file = await pickFile().catch(() => 'notOpened' as const);
      if (state.step !== 'choosing') {
        if (typeof file === 'object') {
          quietly(file.close);
        }
      } else if (typeof file === 'object') {
        await read(device, file);
      } else if (!isWeb || file !== undefined) {
        setState({ step: 'choosing', problem: file });
      }
    },
    restore,
    close() {
      if (state.step === 'made' && !state.wasShared) {
        setState({ ...state, asksToClose: !state.asksToClose });
      } else {
        closeAnyway();
      }
    },
    closeAnyway,
  };
}
