import { useFocusEffect, useIsFocused } from 'expo-router';
import { type RefObject, useCallback, useState, useSyncExternalStore } from 'react';
import { AppState, type HostInstance, Platform } from 'react-native';

import { CardButton } from '@/components/card-button';
import { Icon, type IconName } from '@/components/icon';
import { Announcer, useSpokenText } from '@/components/sync/announcer';
import { useSyncNotices } from '@/components/sync/app-sync';
import { CreateSpaceDialog } from '@/components/sync/create-space-dialog';
import { MissingPhotos } from '@/components/recipes/missing-photos';
import { PreviousPhotosNote } from '@/components/recipes/previous-photos-note';
import {
  DeleteDataDialog,
  type DeletionRequest,
  failedDeletion,
} from '@/components/sync/delete-data-dialog';
import { DisconnectDialog, type Leaving } from '@/components/sync/disconnect-dialog';
import { DialogButton } from '@/components/sync/dialog-button';
import { GoogleButton } from '@/components/sync/google-button';
import { GoogleDialog } from '@/components/sync/google-dialog';
import { GoogleSection } from '@/components/sync/google-section';
import { JoinSpaceDialog } from '@/components/sync/join-space-dialog';
import { PhotosLeft } from '@/components/sync/photos-left';
import { QuestionDialog } from '@/components/sync/question-dialog';
import { ReplaceCodeDialog } from '@/components/sync/replace-code-dialog';
import { SyncCode } from '@/components/sync/sync-code';
import { SyncQr } from '@/components/sync/sync-qr';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoogle } from '@/hooks/use-google';
import { useMembership } from '@/hooks/use-membership';
import { useSpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';
import { appBackup } from '@/lib/backup/app-backup';
import { focusOn } from '@/lib/focus-on';
import { appGoogleEntry } from '@/lib/sync/app-google-entry';
import { appMembership } from '@/lib/sync/app-membership';
import type { MembershipErrorKind } from '@/lib/sync/membership';
import { isOut, whyNoWayBack } from '@/lib/sync/sync-problem';
import { type SyncView, textOfGoogleEntry, viewOfSync, whyCannotStart } from '@/lib/sync/sync-view';
import { useAppStore, useDeviceStorage, useStorageStatus } from '@/store/store-provider';
import { isOnline, watchIsOnline } from '@/sync/online';
import type { StopReason } from '@/sync/policy';
import { useSync } from '@/sync/sync-provider';
import type { AppSyncState } from '@/sync/sync-switch';

const LOOKS: Readonly<
  Record<SyncView['look'], Readonly<{ icon: IconName; colorClassName: string }>>
> = {
  good: { icon: 'circle-check', colorClassName: 'accent-primary' },
  working: { icon: 'arrows-rotate', colorClassName: 'accent-muted-foreground' },
  paused: { icon: 'pause', colorClassName: 'accent-muted-foreground' },
  warning: { icon: 'triangle-exclamation', colorClassName: 'accent-highlight' },
};

/** How sync is going: always in words and with an icon, never only a color. */
function StatusRow({ look, title, detail, extra }: Omit<SyncView, 'canRetry' | 'announcement'>) {
  const { icon, colorClassName } = LOOKS[look];
  return (
    <HStack space="md" className="items-start">
      <Icon name={icon} size={20} colorClassName={colorClassName} className="mt-0.5" />
      <VStack className="flex-1">
        <Text bold>{title}</Text>
        {detail === undefined ? null : <Text size="sm">{detail}</Text>}
        {extra === undefined ? null : (
          <Text size="sm" className="text-muted-foreground">
            {extra}
          </Text>
        )}
      </VStack>
    </HStack>
  );
}

type CodeSectionProps = Readonly<{
  /** Only one that works, as far as this device knows. */
  code?: string;
  /** Without `code`: the server said that the kept one doesn't work, so there is nothing to wait for. */
  isOld: boolean;
  /** This device got in with Google, so it never had one. */
  isMissing: boolean;
  /** Without a code there is no way back in, as far as the server said, and why. */
  noWayBack?: 'none' | 'other_device';
  isReplacing: boolean;
  onReplace: () => void;
}>;

/**
 * Shows or hides the code, hidden at first: whoever sees it can change the recipes. Without one that
 * surely works, asking for another is the way to get it.
 */
function CodeSection({
  code,
  isOld,
  isMissing,
  noWayBack,
  isReplacing,
  onReplace,
}: CodeSectionProps) {
  const [isShown, setIsShown] = useState(false);
  const strings = es.sync;
  // One that has Google needs no code: nothing is wrong.
  const isNeeded = code === undefined && (!isMissing || noWayBack !== undefined);
  function whyNoCode(): string {
    if (isMissing) return noWayBack === undefined ? strings.noCode : strings.noWayBack[noWayBack];
    return isOld ? strings.codeIsOld : strings.codeMayBeOld;
  }
  useFocusEffect(
    useCallback(() => {
      const hide = () => setIsShown(false);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') hide();
      });
      return () => {
        subscription.remove();
        hide(); // Another screen is in view.
      };
    }, []),
  );
  return (
    <>
      {code === undefined ? (
        <Text bold={isNeeded || isReplacing}>
          {isReplacing ? strings.replaceDialog.pending : whyNoCode()}
        </Text>
      ) : null}
      <HStack space="md" className="flex-wrap">
        {code === undefined ? null : (
          <CardButton
            label={isShown ? strings.hideCode : strings.showCode}
            isExpanded={isShown}
            onPress={() => setIsShown(!isShown)}
          />
        )}
        {/* The same button with and without a code, so that it keeps the focus. */}
        <CardButton isMain={isNeeded} label={strings.replaceCode} onPress={onReplace} />
      </HStack>
      {code !== undefined && isShown ? (
        <>
          {/* Another code starts without «Código copiado». */}
          <SyncCode key={code} code={code} />
          <SyncQr code={code} />
          <Text size="sm">{strings.anyoneWithCode}</Text>
          <Text size="sm">{strings.keepCode}</Text>
        </>
      ) : null}
    </>
  );
}

const noWatch = () => () => undefined;

const isStoppedBy = (state: AppSyncState, reason: StopReason) =>
  state.status === 'stopped' && state.reason === reason;

type OpenDialog =
  'create' | 'google' | 'join' | 'replace' | 'disconnect' | 'delete' | 'unlink' | 'goBack';

/** A link that was opened: another object each time. */
export type SyncLink = Readonly<{ code: string }>;

type SyncCardProps = Readonly<{
  /** Its title, which gets the focus when the card is opened or a button of it goes away. */
  heading: RefObject<HostInstance | null>;
  /** The last link opened. It only fills in the code, as joining takes a press. */
  link?: SyncLink;
}>;

/** The Ajustes card that connects this device to the others, says how it goes, and disconnects it. */
export function SyncCard({ heading, link }: SyncCardProps) {
  const strings = es.sync;
  const store = useAppStore();
  const { save } = useDeviceStorage();
  const membership = useMembership();
  const { state, retry } = useSync();
  const storageStatus = useStorageStatus();
  const { tooLarge } = useSyncNotices();
  const [dialog, setDialog] = useState<OpenDialog>();
  /** It opens once the one before is off the screen: iOS doesn't show two at once. */
  const [nextDialog, setNextDialog] = useState<OpenDialog | 'backup'>();
  /** The last dialog is still fading out. */
  const [isClosing, setIsClosing] = useState(false);
  /**
   * For the dialogs that an answer may open. Not over another screen, which may have a dialog too,
   * nor while one closes: iOS wouldn't show it. It opens as soon as neither is true.
   */
  const mayOpenAlone = useIsFocused() && !isClosing;
  /** Another number is another dialog, with only the code of the link that opened it, if any. */
  const [joining, setJoining] = useState<Readonly<{ number: number; linkedCode?: string }>>({
    number: 0,
  });
  const [seenLink, setSeenLink] = useState<SyncLink>();
  const google = useGoogle();
  const [seenEntry, setSeenEntry] = useState(google.entry);
  /** Why the last link did nothing. */
  const [unusedLink, setUnusedLink] = useState<keyof typeof strings.linkNotUsed>();
  /** The last «Volver a las recetas de antes» found that they no longer open here. */
  const [isOldPlaceGone, setIsOldPlaceGone] = useState(false);
  /** How this device left its space, if it was just now. */
  const [leftBy, setLeftBy] = useState<'left' | 'deleted'>();
  const [deletion, setDeletion] = useState<DeletionRequest>({ status: 'idle' });
  const [hasRetriedReading, setHasRetriedReading] = useState(false);
  /** The place that `unlink` and `goBack` ask about. Another tab may have changed it since. */
  const [askedId, setAskedId] = useState('');
  /** The buttons that the card had when one of them opened the dialog. */
  const [openedFrom, setOpenedFrom] = useState<typeof buttons>();
  const creation = useSpaceRequest();
  const replacement = useSpaceRequest();
  /** What the device kept when the last new code came. */
  const [keptAtAnswer, setKeptAtAnswer] = useState(membership);
  const isReplacing = replacement.request.status === 'pending';

  const isWeb = Platform.OS === 'web';
  const isMember = membership.status === 'member';
  /** Removed, or its space was deleted. */
  const isRemoved = isMember && isOut(state);
  const isSpaceDeleted = isMember && isStoppedBy(state, 'spaceDeleted');
  /** For a dialog that was open: another tab may have deleted everything. */
  const wasDeleted = membership.status === 'none' && membership.wasDeleted === true;
  /** Another tab may have changed the space since the question was opened. */
  const isAboutThisSpace = isMember && deletion.id === membership.id;
  const isUnfinished = isAboutThisSpace && deletion.status === 'failed' && deletion.isUnfinished;
  /** The space may be still there, so the person can ask again although the room closed. */
  const canDeleteAgain =
    isSpaceDeleted && (isUnfinished || (isAboutThisSpace && deletion.status === 'pending'));
  const codeMayBeOld = isMember && membership.codeMayBeOld;
  const codeIsOld = isMember && membership.codeIsOld;
  const hasNoCode = isMember && membership.code === undefined;
  const access = isMember ? membership.google : undefined;
  const hasGoogle = access === 'this_device' || access === 'other_device';
  const hasNewerRequest =
    isMember &&
    keptAtAnswer.status === 'member' &&
    (membership.code !== keptAtAnswer.code || membership.askedAt !== keptAtAnswer.askedAt);
  const goodCode = isMember && !isRemoved && !codeMayBeOld ? membership.code : undefined;
  function whyLeaving(): Leaving['reason'] {
    if (isSpaceDeleted) return 'spaceDeleted';
    if (isRemoved) return 'revoked';
    if (membership.status === 'unreadable') return 'unreadable';
    if (hasNoCode) {
      // Only while Google lets people in: it may be off.
      return access === 'this_device' && google.isOffered ? 'noCodeButGoogle' : 'noCode';
    }
    return codeMayBeOld ? 'codeInDoubt' : 'member';
  }
  const isMoving = isMember && membership.isMoving === true;
  /** What the buttons depend on. */
  const buttons = [membership.status, isRemoved, isMoving, access, google.isOffered].join();
  const view = viewOfSync(state, {
    storageStatus,
    isOnline: useSyncExternalStore(watchIsOnline, isOnline, isOnline),
    isWeb,
    tooLarge,
    isMoving,
  });
  /** Read again each time that the state of sync changes, as the mark has no watchers of its own. */
  const readFirstSync = () => isMember && membership.access.firstSyncDone();
  const isFirstSyncDone = useSyncExternalStore(noWatch, readFirstSync, readFirstSync);
  const cannotStart = whyCannotStart(storageStatus, isWeb);
  /** The browser blocks everything, so there may never have been anything to read. */
  const isBlocked = membership.status === 'unreadable' && storageStatus === 'refused';
  const { unreadable } = strings;
  const unreadableMessage = hasRetriedReading ? unreadable.stillUnreadable : unreadable.message;

  // A removed device has its own text, which says how to join again.
  const linkText =
    unusedLink === undefined || !isMember || isRemoved
      ? undefined
      : strings.linkNotUsed[unusedLink];
  const placeText =
    isOldPlaceGone && isMember
      ? strings.oldPlaceGone[isRemoved ? 'removed' : 'inAccount']
      : linkText;

  /** Why the last sign-in brought nothing. The dialog says the rest. */
  const googleProblem =
    dialog === 'google' || google.entry.status !== 'idle'
      ? undefined
      : textOfGoogleEntry(google.entry, isWeb);

  function textToRead(): string | undefined {
    switch (membership.status) {
      case 'member':
        return placeText ?? view.announcement;
      case 'unreadable':
        return isBlocked ? cannotStart : `${unreadable.title}. ${unreadableMessage}`;
      case 'none':
        return googleProblem ?? (leftBy === undefined ? '' : strings[leftBy]);
    }
  }
  const [spoken, setSpoken] = useSpokenText(textToRead());

  const { status } = membership;
  /** The dialog gives the focus back to the button that opened it, unless that one is gone. */
  function onDialogClosed() {
    setIsClosing(false);
    if (nextDialog === 'backup') {
      setNextDialog(undefined);
      void appBackup.make(store); // Its own dialog is in the storage card.
    } else if (nextDialog !== undefined) {
      setNextDialog(undefined);
      open(nextDialog);
    } else if (dialog === undefined && openedFrom !== buttons) {
      focusOn(heading.current);
    }
  }

  function open(next: OpenDialog, linkedCode?: string) {
    setOpenedFrom(buttons);
    setIsClosing(false); // A press always opens it.
    setLeftBy(undefined);
    setUnusedLink(undefined);
    setIsOldPlaceGone(false);
    if (next === 'join') {
      setJoining(({ number }) => ({ number: number + 1, linkedCode }));
    }
    if (next === 'replace') {
      replacement.reset(); // Unless it is still being asked.
    }
    if (isMember) {
      setAskedId(membership.id);
    }
    if (next === 'delete' && isMember) {
      const { id } = membership;
      // One that isn't done yet still counts, but only for the space that it was about.
      setDeletion((now) =>
        now.id === id && (now.status === 'pending' || (now.status === 'failed' && now.isUnfinished))
          ? now
          : { status: 'idle', id },
      );
    }
    setDialog(next);
  }
  async function replaceCode() {
    await replacement.start(
      async () => {
        // Without a network nothing is asked, or a code that works would be in doubt.
        const answer = isOnline()
          ? await appMembership.replaceCode()
          : ({ error: 'not_asked' } as const);
        setKeptAtAnswer(appMembership.getState());
        if ('error' in answer && answer.error === 'revoked') {
          retry(); // The connection may not know it yet, and then the card says it.
        }
        return answer;
      },
      () => undefined,
    );
    // Also if it was closed meanwhile: the person must know which code works.
    setDialog('replace');
  }
  async function deleteData() {
    const { id } = deletion;
    if (id === undefined) {
      return; // Nobody was asked.
    }
    if (!isOnline()) {
      setDeletion(failedDeletion(id, 'notAsked', deletion));
      return;
    }
    setDeletion({ status: 'pending', id });
    const answer = await appMembership.deleteCloudData(id);
    // The question may be another by now.
    const settle = (after: DeletionRequest) => setDeletion((now) => (now.id === id ? after : now));
    const kept = appMembership.getState();
    const isInAnother = kept.status === 'member' && kept.id !== id;
    if ('deleted' in answer) {
      settle({ status: 'done', id });
      if (isInAnother) {
        return;
      }
      setLeftBy('deleted');
      close();
      return;
    }
    settle(failedDeletion(id, answer.error, deletion));
    if (isInAnother) {
      return; // It was about a space that this device has left.
    }
    if (answer.error === 'revoked') {
      retry(); // The connection may not know it yet, and then the card says it.
    }
    // Also if it was closed meanwhile: the person must know that it may not be done.
    setDialog('delete');
  }
  async function goBack(): Promise<Readonly<{ error?: MembershipErrorKind }>> {
    const { error } = await appMembership.goBack(askedId);
    if (error !== 'old_place_gone') return { error };
    setIsOldPlaceGone(true); // The card says it: the question closes, as there is nowhere to go back.
    return {};
  }
  function close() {
    setDialog(undefined);
    setIsClosing(true);
  }

  // The question never becomes one about another space.
  if (dialog === 'delete' && isMember && !isAboutThisSpace) {
    if (mayOpenAlone) {
      close();
    } else {
      setDialog(undefined); // It isn't on the screen, so nothing fades out.
    }
  }

  // Done, here or in another tab, or there is nothing left to ask about.
  if ((dialog === 'unlink' && access === 'none') || (dialog === 'goBack' && !isMoving)) {
    close();
  }

  // What came back from Google goes on by itself. A creation whose dialog was closed says how it ended.
  if (google.entry !== seenEntry) {
    setSeenEntry(google.entry);
    const { status: step } = google.entry;
    const isOver = step === 'entered' && google.entry.hasLostCode !== true;
    if (isOver && dialog === 'google') {
      close();
    } else if (['entering', 'linking', 'created', 'failed'].includes(step) && dialog !== 'google') {
      open('google');
    }
  }

  if (link !== seenLink) {
    setSeenLink(link);
    if (link !== undefined && membership.status === 'member') {
      const sameCode = codeMayBeOld ? 'mayBeOld' : 'sameCode';
      setUnusedLink(link.code === membership.code ? sameCode : 'otherCode');
    } else if (link !== undefined && status === 'none' && cannotStart === undefined) {
      open('join', link.code);
    } // Otherwise the card already says what is wrong.
  }

  function openGoogle() {
    appGoogleEntry.reset();
    open('google');
  }

  return (
    <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
      <Heading ref={heading} size="lg" className="web:outline-none" tabIndex={-1}>
        {strings.section}
      </Heading>
      <Announcer text={spoken} />
      {membership.status === 'none' ? (
        <>
          {googleProblem === undefined ? null : <Text bold>{googleProblem}</Text>}
          {leftBy === undefined ? null : <Text bold>{strings[leftBy]}</Text>}
          <Text>{google.isOffered ? strings.introWithGoogle : strings.intro}</Text>
          <Text className="text-muted-foreground">{strings.staysHere}</Text>
          {cannotStart === undefined ? (
            <HStack space="md" className="flex-wrap">
              {/* Both are as good a way to start. */}
              {google.isOffered ? <GoogleButton onPress={openGoogle} /> : null}
              <CardButton
                isMain
                label={strings.create}
                onPress={() => {
                  creation.reset();
                  open('create');
                }}
              />
              <CardButton label={strings.join} onPress={() => open('join')} />
            </HStack>
          ) : (
            <Text bold>{cannotStart}</Text>
          )}
        </>
      ) : null}
      {isBlocked ? <Text>{cannotStart}</Text> : null}
      {membership.status === 'unreadable' && !isBlocked ? (
        <>
          <StatusRow look="warning" title={unreadable.title} detail={unreadableMessage} />
          <HStack space="md" className="flex-wrap">
            <CardButton
              isMain
              label={strings.retry}
              onPress={() => {
                setHasRetriedReading(true);
                appMembership.refresh();
                if (appMembership.getState().status !== 'unreadable') {
                  focusOn(heading.current); // This button is gone.
                }
              }}
            />
            <CardButton label={unreadable.forget} onPress={() => open('disconnect')} />
          </HStack>
        </>
      ) : null}
      {isMember ? (
        <>
          {placeText === undefined ? null : <Text bold>{placeText}</Text>}
          <StatusRow look={view.look} title={view.title} detail={view.detail} extra={view.extra} />
          <PhotosLeft />
          {hasGoogle && !isMoving && tooLarge === undefined && isStoppedBy(state, 'spaceFull') ? (
            <Text size="sm">
              {google.isOffered ? strings.fullTakeGoogleAway : strings.fullWithGoogle}
            </Text>
          ) : null}
          {view.canRetry ? (
            <HStack>
              <CardButton
                isMain
                label={strings.retry}
                onPress={() => {
                  setSpoken(strings.status.connecting.title);
                  retry();
                  focusOn(heading.current); // This button goes while it connects.
                }}
              />
            </HStack>
          ) : null}
          {isMoving ? (
            <>
              {state.status === 'stopped' ? null : (
                <>
                  <Text bold>{strings.moving.title}</Text>
                  <Text>{strings.moving.detail}</Text>
                </>
              )}
              <HStack>
                <CardButton
                  isMain={state.status === 'stopped'}
                  label={strings.moving.goBack}
                  onPress={() => open('goBack')}
                />
              </HStack>
            </>
          ) : null}
          {isRemoved && !isSpaceDeleted && !isMoving && google.isOffered ? (
            <Text size="sm">{strings.removedWithGoogle}</Text>
          ) : null}
          {isRemoved || isMoving ? null : (
            <CodeSection
              code={goodCode}
              isOld={codeIsOld}
              isMissing={hasNoCode}
              noWayBack={whyNoWayBack(membership)}
              isReplacing={isReplacing}
              onReplace={() => open('replace')}
            />
          )}
          {isRemoved || isMoving ? null : (
            <GoogleSection
              membership={membership}
              isOffered={google.isOffered}
              onSignIn={() => (isReplacing ? open('replace') : openGoogle())}
              onUnlink={() => open(isReplacing ? 'replace' : 'unlink')}
            />
          )}
          <Text className="text-muted-foreground">{strings.staysHere}</Text>
          {/* Until it has moved it can only go back: leaving would forget both places. */}
          {isMoving ? null : (
            <HStack space="md" className="flex-wrap">
              <CardButton
                label={isRemoved && !isSpaceDeleted ? strings.leaveToJoin : strings.disconnect}
                // It can't leave until the new code comes, or the code could be lost.
                onPress={() => open(isReplacing ? 'replace' : 'disconnect')}
              />
              {isRemoved && !canDeleteAgain ? null : (
                <CardButton
                  label={strings.deleteData}
                  onPress={() => open(isReplacing ? 'replace' : 'delete')}
                />
              )}
            </HStack>
          )}
        </>
      ) : null}
      <CreateSpaceDialog
        visible={dialog === 'create' && mayOpenAlone}
        request={creation.request}
        onCreate={() => void creation.start(appMembership.createSpace, () => setDialog('create'))}
        onClose={close}
        onClosed={onDialogClosed}
      />
      <GoogleDialog
        visible={dialog === 'google' && mayOpenAlone}
        entry={google.entry}
        ownSpace={
          isMember
            ? { code: goodCode, hasAccount: hasGoogle, isBehind: view.look !== 'good' }
            : undefined
        }
        onLeave={() => void appGoogleEntry.leave(save, isMember ? membership.id : undefined)}
        onCreate={() => void appGoogleEntry.create()}
        onMove={() => void appGoogleEntry.move()}
        onRetry={() => void appGoogleEntry.retry()}
        onClose={() => {
          appGoogleEntry.cancel();
          close();
        }}
        onClosed={onDialogClosed}
      />
      <JoinSpaceDialog
        key={joining.number}
        linkedCode={joining.linkedCode}
        visible={dialog === 'join'}
        onClose={close}
        onClosed={onDialogClosed}
      />
      <ReplaceCodeDialog
        visible={dialog === 'replace' && mayOpenAlone}
        request={replacement.request}
        goodCode={goodCode}
        codeMayBeOld={codeMayBeOld}
        codeIsOld={codeIsOld}
        hasNoCode={hasNoCode}
        removesGoogle={access === 'other_device'}
        hasNewerRequest={hasNewerRequest}
        isRevoked={isRemoved}
        onReplace={() => void replaceCode()}
        onClose={close}
        onClosed={onDialogClosed}
      />
      <DeleteDataDialog
        visible={dialog === 'delete' && mayOpenAlone}
        request={deletion}
        isSpaceDeleted={isMember ? isSpaceDeleted && !isUnfinished : wasDeleted}
        isMember={isMember}
        mayHaveGoogle={hasGoogle || (hasNoCode && access === undefined)}
        isBehind={view.look !== 'good' && !isSpaceDeleted}
        blockedBy={storageStatus !== 'ok' ? 'notKept' : isFirstSyncDone ? undefined : 'firstSync'}
        onDelete={() => void deleteData()}
        onBackup={() => {
          setNextDialog('backup');
          close();
        }}
        onClose={close}
        onClosed={onDialogClosed}
      />
      <QuestionDialog
        visible={dialog === 'unlink'}
        title={strings.unlinkDialog.title}
        confirmLabel={strings.unlinkDialog.confirm}
        pendingLabel={strings.unlinkDialog.pending}
        destructive
        isBlocked={goodCode === undefined}
        onConfirm={() => appMembership.unlinkGoogle(askedId)}
        onClose={close}
        onClosed={onDialogClosed}
      >
        <Text>{strings.unlinkDialog.message}</Text>
        {goodCode === undefined ? (
          <>
            <Text bold>{strings.unlinkDialog.needsCode}</Text>
            <DialogButton
              label={strings.replaceCode}
              onPress={() => {
                setNextDialog('replace');
                close();
              }}
            />
          </>
        ) : (
          <>
            <Text bold>{strings.unlinkDialog.saveCode}</Text>
            <SyncCode code={goodCode} />
          </>
        )}
      </QuestionDialog>
      <QuestionDialog
        visible={dialog === 'goBack'}
        title={strings.goBackDialog.title}
        confirmLabel={strings.goBackDialog.confirm}
        pendingLabel={strings.goBackDialog.pending}
        onConfirm={goBack}
        onClose={close}
        onClosed={onDialogClosed}
      >
        <MissingPhotos before="leave" />
        <PreviousPhotosNote before="move" />
        <Text>{strings.goBackDialog.message}</Text>
        <Text>{strings.goBackDialog.merged}</Text>
        <Text>{strings.goBackDialog.deleted}</Text>
      </QuestionDialog>
      <DisconnectDialog
        visible={dialog === 'disconnect'}
        leaving={{ reason: whyLeaving(), code: goodCode }}
        onReplaceCode={() => setNextDialog('replace')}
        onLeft={() => {
          setLeftBy('left');
          setHasRetriedReading(false);
          close();
        }}
        onClose={close}
        onClosed={onDialogClosed}
      />
    </VStack>
  );
}
