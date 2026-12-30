import { useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { CardButton } from '@/components/card-button';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { ConfirmActions } from '@/components/confirm-dialog';
import { MissingPhotos } from '@/components/recipes/missing-photos';
import { PreviousPhotosNote } from '@/components/recipes/previous-photos-note';
import { Announcer } from '@/components/sync/announcer';
import { DialogButton } from '@/components/sync/dialog-button';
import { GoogleButton } from '@/components/sync/google-button';
import { NewSpaceCode } from '@/components/sync/new-space-code';
import { SyncCode } from '@/components/sync/sync-code';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import type { GoogleEntryState } from '@/lib/sync/google-entry';
import { textOfGoogleEntry } from '@/lib/sync/sync-view';

/** The space that this device is in, and would stay in or move from. */
type OwnSpace = Readonly<{
  /** The code to save before leaving it, if it is known to be good. */
  code?: string;
  /** It opens with another Google account too. */
  hasAccount: boolean;
  /** This device isn't up to date with it. */
  isBehind: boolean;
}>;

type GoogleDialogProps = Readonly<{
  visible: boolean;
  entry: GoogleEntryState;
  /** Without it, this device isn't in a space. */
  ownSpace?: OwnSpace;
  /** Goes to Google, to choose an account. */
  onLeave: () => void;
  onCreate: () => void;
  onMove: () => void;
  onRetry: () => void;
  onClose: () => void;
  onClosed: () => void;
}>;

type Look = Readonly<{ title: string; detail: string }>;

/** What it shows while the server is asked and nobody has to do anything. */
function lookOfWait(status: GoogleEntryState['status']): Look | undefined {
  const texts = es.sync.googleDialog;
  switch (status) {
    case 'entering':
    case 'entered':
      return { title: texts.entering, detail: texts.enteringDetail };
    case 'linking':
      return { title: texts.linking, detail: texts.linkingDetail };
    case 'moving':
      return { title: texts.moving, detail: texts.movingDetail };
    default:
      return undefined;
  }
}

/** What moving means for the space that this device leaves, before it does. */
function AskingMove({ code, hasAccount, isBehind }: OwnSpace) {
  const texts = es.sync.googleDialog.askingMove;
  const withCode = hasAccount ? texts.codeOrAccount : texts.code;
  return (
    <>
      {/* First, so that it is in view on a small phone, where the button always is. */}
      {code === undefined ? (
        <Text bold>{texts.noCode}</Text>
      ) : (
        <>
          <Text bold>{texts.saveCode}</Text>
          <SyncCode code={code} />
        </>
      )}
      {isBehind ? <Text bold>{texts.behind}</Text> : null}
      <MissingPhotos before="leave" />
      <PreviousPhotosNote before="move" />
      <Text>{texts.question}</Text>
      <Text>{texts.others}</Text>
      {code === undefined ? null : <Text>{withCode}</Text>}
      <Text>{es.sync.googleDialog.deletedBefore}</Text>
    </>
  );
}

/**
 * Signing in with Google. Before leaving the page it says what will happen to the recipes, so that on
 * the way back the device joins, or lets the account in, by itself. Only creating a space and moving to
 * another one are asked then.
 */
export function GoogleDialog({
  visible,
  entry: now,
  ownSpace,
  onLeave,
  onCreate,
  onMove,
  onRetry,
  onClose,
  onClosed,
}: GoogleDialogProps) {
  // While it closes it still shows, and by then the sign-in is forgotten.
  const [entry, setEntry] = useState(now);
  if (visible && entry !== now) {
    setEntry(now);
  }
  const strings = es.sync;
  const texts = strings.googleDialog;
  const { status } = entry;
  const isAsking = status === 'asking' || status === 'creating';
  const hasLostCode = status === 'entered' && entry.hasLostCode === true;
  const isDone = status === 'created' || status === 'linked' || hasLostCode;
  const wait = hasLostCode ? undefined : lookOfWait(status);
  const problem = textOfGoogleEntry(entry, Platform.OS === 'web');

  function title(): string {
    if (isDone) return texts.doneTitle;
    if (wait !== undefined) return wait.title;
    if (status === 'askingMove') return texts.askingMove.title;
    return isAsking ? texts.asking.title : texts.title;
  }

  function footer() {
    if (isDone) {
      return <DialogButton label={strings.done} onPress={onClose} />;
    }
    if (wait !== undefined) {
      return <DialogButton label={strings.cancel} onPress={onClose} />;
    }
    if (status === 'askingMove') {
      return (
        <ConfirmActions
          confirmLabel={texts.askingMove.confirm}
          cancelLabel={strings.cancel}
          onConfirm={onMove}
          onCancel={onClose}
        />
      );
    }
    if (isAsking) {
      return (
        <ConfirmActions
          confirmLabel={texts.asking.confirm}
          cancelLabel={status === 'creating' ? strings.close : strings.cancel}
          busyLabel={status === 'creating' ? texts.asking.pending : undefined}
          onConfirm={onCreate}
          onCancel={onClose}
        />
      );
    }
    if (status === 'failed' && entry.error === 'already_member') {
      return <DialogButton label={strings.close} onPress={onClose} />; // Another tab did it.
    }
    if (status === 'failed' && entry.retry !== undefined) {
      return (
        <ConfirmActions
          confirmLabel={strings.retry}
          cancelLabel={strings.cancel}
          onConfirm={onRetry}
          onCancel={onClose}
        />
      );
    }
    return (
      <HStack space="md" className="flex-wrap justify-end">
        <CardButton label={strings.cancel} onPress={onClose} />
        <GoogleButton
          busyLabel={status === 'leaving' ? texts.leaving : undefined}
          onPress={onLeave}
        />
      </HStack>
    );
  }

  return (
    <AppDialog
      visible={visible}
      title={title()}
      step={title()}
      onRequestClose={onClose}
      onClosed={onClosed}
      overlay={<TurnstileHost topOnPhones />}
      footer={footer()}
    >
      <Announcer text={problem ?? ''} />
      {/* First, so that it is in view on any screen. Read aloud by the announcer. */}
      {problem === undefined ? null : <Text className="text-destructive">{problem}</Text>}
      {status === 'created' ? (
        <NewSpaceCode code={entry.code} isSaved={entry.isSaved} keepText={texts.keepCode} />
      ) : null}
      {status === 'linked' ? <Text>{texts.linked}</Text> : null}
      {hasLostCode ? <Text>{texts.lostCode}</Text> : null}
      {wait === undefined ? null : <Text>{wait.detail}</Text>}
      {status === 'askingMove' && ownSpace !== undefined ? <AskingMove {...ownSpace} /> : null}
      {isAsking ? (
        <>
          <Text>{texts.asking.question}</Text>
          <Text>{texts.asking.expected}</Text>
          {status === 'asking' ? (
            <HStack>
              <CardButton label={texts.asking.otherAccount} onPress={onLeave} />
            </HStack>
          ) : null}
        </>
      ) : null}
      {status === 'idle' || status === 'leaving' || status === 'notLeft' ? (
        <>
          {ownSpace === undefined ? (
            <>
              <Text>{texts.intro}</Text>
              <Text>{texts.deletedBefore}</Text>
            </>
          ) : (
            <Text>{texts.introOfMember}</Text>
          )}
          <Text>{texts.whoEnters}</Text>
          <Text className="text-muted-foreground">{texts.privacy}</Text>
        </>
      ) : null}
    </AppDialog>
  );
}
