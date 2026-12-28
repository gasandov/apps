import { useRouter } from 'expo-router';
import { type ReactNode, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { BackupProgress } from '@/components/backup/backup-progress';
import { CardButton } from '@/components/card-button';
import { Announcer } from '@/components/sync/announcer';
import { DialogButton } from '@/components/sync/dialog-button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useMembership } from '@/hooks/use-membership';
import { es } from '@/i18n/es';
import { appBackup } from '@/lib/backup/app-backup';
import type { BackupState, ReadySummary } from '@/lib/backup/backup-job';
import {
  contentsText,
  countLines,
  dayOfBackup,
  photoLines,
  problemLines,
  reachesOtherDevices,
} from '@/lib/backup/backup-text';
import { SYNC_SECTION } from '@/lib/sync/sync-link';
import type { StorageStatus } from '@/store/device-storage';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';
import { useSync } from '@/sync/sync-provider';

type Content = Readonly<{
  title: string;
  /** For a question inside a step, which the focus must go to. */
  question?: string;
  /** Read aloud when it appears. */
  lines: readonly string[];
  /** The first line is what the person must know, such as an error. */
  isUrgent?: boolean;
  /** Instead of the lines. */
  percent?: number;
  /** Asks to connect this device first. */
  showsJoinFirst?: boolean;
  footer?: ReactNode;
}>;

type SpaceLink = 'synced' | 'alone' | 'unknown';

type ActionsProps = Readonly<{
  /** The button on the left, which goes back or repeats something. */
  other?: Readonly<{ label: string; onPress: () => void }>;
  main: Readonly<{ label: string; busyLabel?: string; onPress: () => void }>;
}>;

function Actions({ other, main }: ActionsProps) {
  return (
    <HStack space="md" className="flex-wrap justify-end">
      {other === undefined ? null : <CardButton {...other} />}
      {/* Shrinks, so that large text doesn't leave the card. */}
      <View className="shrink">
        <DialogButton {...main} />
      </View>
    </HStack>
  );
}

/** So that a screen reader pauses after each line. */
const asSentence = (line: string) => (/[.?…]$/.test(line) ? line : `${line}.`);

const close = { label: es.backup.close, onPress: appBackup.close };
const cancel = { label: es.backup.cancel, onPress: appBackup.close };
const done = { label: es.backup.done, onPress: appBackup.close };

function madeContent(
  state: Extract<BackupState, { step: 'made' }>,
  { isWeb, hasOtherDevices }: Readonly<{ isWeb: boolean; hasOtherDevices: boolean }>,
): Content {
  const { made } = es.backup;
  if (state.asksToClose) {
    const { title, message, confirm, back } = made.leaving;
    return {
      title,
      question: 'leaving',
      lines: [message],
      footer: (
        <Actions
          other={{ label: confirm, onPress: appBackup.closeAnyway }}
          main={{ label: back, onPress: appBackup.close }}
        />
      ),
    };
  }
  const texts = isWeb ? made.browser : made.phone;
  const { sharing, fileName } = state;
  const share = {
    label: sharing === 'shared' ? texts.again : texts.action,
    onPress: () => void appBackup.share(),
  };
  return {
    title: sharing === 'shared' ? made.title : made.notSavedTitle,
    lines: [
      contentsText(state),
      ...photoLines(state, hasOtherDevices),
      ...problemLines(state.written.problems, 'making'),
      sharing === 'shared' ? texts.shared(fileName) : texts[sharing],
    ],
    footer:
      sharing === 'shared' ? (
        <Actions other={share} main={done} />
      ) : (
        <Actions
          main={{ ...share, busyLabel: sharing === 'pending' ? texts.pending : undefined }}
        />
      ),
  };
}

function summaryContent(state: ReadySummary, link: SpaceLink): Content {
  const texts = es.backup.summary;
  const { createdAt, counts, hasChanges, hasFailed, isCut } = state;
  const found = [
    ...countLines(counts),
    ...problemLines(state.problems, 'restoring'),
    ...(isCut ? [texts.isCut] : []),
  ];
  if (!hasChanges) {
    const isEmpty = countLines(counts).length === 0;
    return {
      title: texts.nothingTitle,
      lines: [dayOfBackup(createdAt), isEmpty ? texts.empty : texts.nothing, ...found],
      footer: <Actions main={close} />,
    };
  }
  return {
    title: hasFailed ? texts.failedTitle : texts.title,
    isUrgent: hasFailed,
    showsJoinFirst: link === 'alone',
    lines: [
      ...(hasFailed ? [texts.failed] : []),
      dayOfBackup(createdAt),
      ...found,
      texts.nothingDeleted,
      ...(link === 'synced' && reachesOtherDevices(counts) ? [texts.synced] : []),
    ],
    footer: (
      <Actions
        other={cancel}
        main={{
          label: hasFailed ? texts.retry : texts.confirm,
          onPress: () => void appBackup.restore(),
        }}
      />
    ),
  };
}

/** Whether what changes here reaches other devices. A device that was removed is alone. */
function useSpaceLink(): SpaceLink {
  const { status } = useMembership();
  const { state } = useSync();
  if (status === 'unreadable') {
    return 'unknown';
  }
  const isRevoked = state.status === 'stopped' && state.reason === 'revoked';
  return status === 'member' && !isRevoked ? 'synced' : 'alone';
}

/** A new phone may already have its recipes in a space, so this goes before the summary. */
function JoinFirst({ onJoin }: Readonly<{ onJoin: () => void }>) {
  const { title, message } = es.backup.summary.joinFirst;
  return (
    <VStack space="sm" className="rounded-lg border border-highlight p-3">
      <Text bold>{title}</Text>
      <Text>{message}</Text>
      <HStack>
        <CardButton label={es.sync.join} onPress={onJoin} />
      </HStack>
    </VStack>
  );
}

/** The one dialog for backups. Its content is the step where the job is. */
export function BackupDialog({
  isWeb,
  status,
}: Readonly<{ isWeb: boolean; status: StorageStatus }>) {
  const strings = es.backup;
  const notLoaded =
    status === 'refused' || status === 'saveFailed'
      ? strings.notLoadedUnsaved[status]
      : strings.notLoaded;
  const store = useAppStore();
  const storage = useDeviceStorage();
  const link = useSpaceLink();
  // Also one that was removed: its recipes came from the others, without their photos.
  const hasOtherDevices = useMembership().status !== 'none';
  const router = useRouter();
  /** The sync card takes the focus once this has closed, or the button that opened it gets it. */
  const [goesToSync, setGoesToSync] = useState(false);
  const state = useSyncExternalStore(appBackup.watch, appBackup.getState, appBackup.getState);
  // While it closes it still shows, and by then there is nothing to show.
  const [shown, setShown] = useState(state);
  if (state.step !== 'closed' && state !== shown) {
    setShown(state);
  }

  function contentOf(current: BackupState): Content {
    switch (current.step) {
      case 'closed':
        return { title: '', lines: [] };
      case 'making':
      case 'reading':
        return {
          title: strings[current.step],
          lines: [],
          percent: current.percent,
          footer: <Actions main={cancel} />,
        };
      case 'restoring':
        return { title: strings.restoring, lines: [strings.keepOpen], percent: current.percent };
      case 'made':
        return madeContent(current, { isWeb, hasOtherDevices });
      case 'notMade':
        return {
          title: strings.notMade.title,
          isUrgent: true,
          lines: [current.problem === 'failed' ? strings.notMade.failed : notLoaded],
          footer: (
            <Actions
              other={close}
              main={{ label: strings.notMade.retry, onPress: () => void appBackup.make(store) }}
            />
          ),
        };
      case 'choosing': {
        const { problem, isOpening } = current;
        const texts = strings.choosing;
        // Then nothing is wrong with the file.
        const isFileFine = problem === undefined || problem === 'notLoaded';
        const fileProblems =
          status === 'ok'
            ? strings.fileProblems
            : { ...strings.fileProblems, newerVersion: strings.newerVersionUnsaved };
        const problemText = problem === 'notLoaded' ? notLoaded : problem && fileProblems[problem];
        return {
          title: isFileFine ? texts.title : strings.fileProblems.title,
          isUrgent: problem !== undefined,
          lines: [problemText ?? texts.message],
          footer: (
            <Actions
              other={cancel}
              main={{
                label: isFileFine ? texts.choose : texts.chooseAnother,
                busyLabel: isOpening === true ? texts.opening : undefined,
                onPress: () => void appBackup.pick({ store, storage }),
              }}
            />
          ),
        };
      }
      case 'summary':
        return summaryContent(current, link);
      case 'restored':
        return {
          title: current.isSaved ? strings.restored.title : strings.restored.notSavedTitle,
          isUrgent: !current.isSaved,
          lines: [
            ...(current.isSaved ? [] : [strings.restored.notSaved]),
            ...countLines(current.counts),
            ...problemLines(current.problems, 'restoring'),
            ...(link === 'alone' ? [strings.restored.joinLater] : []),
          ],
          footer: <Actions main={done} />,
        };
    }
  }

  const {
    title,
    question,
    lines,
    isUrgent = false,
    percent,
    showsJoinFirst,
    footer,
  } = contentOf(shown);
  const { joinFirst } = strings.summary;
  const spoken = showsJoinFirst === true ? [joinFirst.title, joinFirst.message, ...lines] : lines;
  return (
    <AppDialog
      visible={state.step !== 'closed'}
      title={title}
      step={question ?? shown.step}
      closeLabel={shown.step === 'restoring' ? undefined : strings.close}
      onRequestClose={appBackup.close}
      onClosed={() => {
        if (goesToSync) {
          setGoesToSync(false);
          router.setParams({ section: SYNC_SECTION });
        }
      }}
      footer={footer}
    >
      <Announcer text={spoken.map(asSentence).join(' ')} />
      {percent === undefined ? null : <BackupProgress label={title} percent={percent} />}
      {showsJoinFirst === true ? (
        <JoinFirst
          onJoin={() => {
            setGoesToSync(true);
            appBackup.close();
          }}
        />
      ) : null}
      {lines.map((line, index) => (
        <Text key={line} bold={isUrgent && index === 0}>
          {line}
        </Text>
      ))}
    </AppDialog>
  );
}
