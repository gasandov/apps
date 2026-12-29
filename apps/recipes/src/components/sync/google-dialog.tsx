import { useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { CardButton } from '@/components/card-button';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { ConfirmActions } from '@/components/confirm-dialog';
import { Announcer } from '@/components/sync/announcer';
import { DialogButton } from '@/components/sync/dialog-button';
import { NewSpaceCode } from '@/components/sync/new-space-code';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import type { GoogleEntryState } from '@/lib/sync/google-entry';
import { textOfGoogleEntry } from '@/lib/sync/sync-view';

type GoogleDialogProps = Readonly<{
  visible: boolean;
  entry: GoogleEntryState;
  /** Goes to Google, to choose an account. */
  onLeave: () => void;
  onCreate: () => void;
  onRetry: () => void;
  onClose: () => void;
  onClosed: () => void;
}>;

/**
 * Getting in with Google. Before leaving the page it says what will happen to the recipes, so that on
 * the way back the device joins by itself. Only creating a space is asked then.
 */
export function GoogleDialog({
  visible,
  entry: now,
  onLeave,
  onCreate,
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
  const isEntering = status === 'entering' || status === 'entered';
  const problem = textOfGoogleEntry(entry, Platform.OS === 'web');

  function title(): string {
    if (status === 'created') return texts.doneTitle;
    if (isEntering) return texts.entering;
    return isAsking ? texts.asking.title : texts.title;
  }

  function footer() {
    if (status === 'created') {
      return <DialogButton label={strings.done} onPress={onClose} />;
    }
    if (isEntering) {
      return <DialogButton label={strings.cancel} onPress={onClose} />;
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
    const canRetry = status === 'failed' && entry.retry !== undefined;
    return (
      <ConfirmActions
        confirmLabel={canRetry ? strings.retry : strings.continueWithGoogle}
        cancelLabel={strings.cancel}
        busyLabel={status === 'leaving' ? texts.leaving : undefined}
        onConfirm={canRetry ? onRetry : onLeave}
        onCancel={onClose}
      />
    );
  }

  return (
    <AppDialog
      visible={visible}
      title={title()}
      step={status === 'created' ? 'code' : isEntering ? 'entering' : isAsking ? 'asking' : 'intro'}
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
      {isEntering ? <Text>{texts.enteringDetail}</Text> : null}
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
          <Text>{texts.intro}</Text>
          <Text>{texts.deletedBefore}</Text>
          <Text>{texts.whoEnters}</Text>
          <Text className="text-muted-foreground">{texts.privacy}</Text>
        </>
      ) : null}
    </AppDialog>
  );
}
