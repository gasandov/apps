import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { ConfirmActions } from '@/components/confirm-dialog';
import { Announcer } from '@/components/sync/announcer';
import { DialogButton } from '@/components/sync/dialog-button';
import { SyncCode } from '@/components/sync/sync-code';
import { SyncQr } from '@/components/sync/sync-qr';
import { Text } from '@/components/ui/text';
import type { SpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';
import { textOfReplaceError } from '@/lib/sync/sync-view';

type ReplaceCodeDialogProps = Readonly<{
  visible: boolean;
  request: SpaceRequest;
  /** The code that this device keeps, if it is known to work. */
  goodCode?: string;
  codeMayBeOld: boolean;
  /** The server said that the kept code doesn't work. */
  codeIsOld: boolean;
  /** Another tab has asked for a code after the answer of `request` came. */
  hasNewerRequest: boolean;
  /** This device was removed, so it can't ask for a code. */
  isRevoked: boolean;
  onReplace: () => void;
  onClose: () => void;
  onClosed: () => void;
}>;

/**
 * The code to save. Not always the one that came: another tab may have asked for another one since.
 * One that this device couldn't keep is only here. One that came in doubt is kept, and shows once
 * the server says that it works.
 */
function codeToShow({
  request,
  goodCode,
  codeMayBeOld,
  hasNewerRequest,
}: Pick<ReplaceCodeDialogProps, 'request' | 'goodCode' | 'codeMayBeOld' | 'hasNewerRequest'>) {
  if (request.status === 'failed' && request.error === 'code_in_doubt') {
    return goodCode;
  }
  if (request.status !== 'done') {
    return undefined;
  }
  // If it couldn't be kept, the doubt is about the one before.
  const isInDoubt = request.isSaved ? codeMayBeOld : hasNewerRequest;
  return goodCode ?? (isInDoubt ? undefined : request.code);
}

/** Says what a new code does to the other devices, asks for one, and then shows it. */
export function ReplaceCodeDialog({
  visible,
  request,
  goodCode,
  codeMayBeOld,
  codeIsOld,
  hasNewerRequest,
  isRevoked,
  onReplace,
  onClose,
  onClosed,
}: ReplaceCodeDialogProps) {
  const strings = es.sync;
  const texts = strings.replaceDialog;
  const isPending = request.status === 'pending';
  const isRemoved = isRevoked || (request.status === 'failed' && request.error === 'revoked');
  const code = isRemoved
    ? undefined
    : codeToShow({ request, goodCode, codeMayBeOld, hasNewerRequest });
  const isDone = code !== undefined;
  const removed = strings.status.stopped.revoked;

  function failure(): string {
    if (isRemoved) {
      return removed.detail;
    }
    if (request.status === 'failed') {
      const isWeb = Platform.OS === 'web';
      return textOfReplaceError(request.error, { codeMayBeOld, codeIsOld, isWeb });
    }
    if (request.status !== 'done' || isDone) {
      return '';
    }
    return codeIsOld ? texts.isOld : texts.inDoubt;
  }
  const failureText = failure();

  function footer() {
    if (isDone || isRemoved) {
      return <DialogButton label={isDone ? strings.done : strings.close} onPress={onClose} />;
    }
    return (
      <ConfirmActions
        confirmLabel={texts.confirm}
        // Once asked, closing it doesn't undo anything.
        cancelLabel={request.status === 'idle' ? strings.cancel : strings.close}
        busyLabel={isPending ? texts.pending : undefined}
        onConfirm={onReplace}
        onCancel={onClose}
      />
    );
  }

  return (
    <AppDialog
      visible={visible}
      title={isDone ? texts.doneTitle : isRemoved ? removed.title : texts.title}
      role={isDone ? 'dialog' : 'alertdialog'}
      step={isDone ? 'code' : isRemoved ? 'removed' : 'intro'}
      onRequestClose={onClose}
      // A tap outside must not hide a code that may be nowhere else.
      onBackdropPress={isDone ? undefined : onClose}
      onClosed={onClosed}
      footer={footer()}
    >
      <Announcer text={failureText} />
      {isDone ? (
        <>
          {goodCode === undefined && request.status === 'done' && !request.isSaved ? (
            <Text bold role="alert">
              {texts.notSaved}
            </Text>
          ) : null}
          {/* Another code starts without «Código copiado». */}
          <SyncCode key={code} code={code} />
          <Text>{strings.keepCode}</Text>
          <Text className="text-muted-foreground">{texts.howToUse}</Text>
          <SyncQr code={code} />
        </>
      ) : (
        <>
          {/* First, so that it is in view on any screen. Read aloud by the announcer. */}
          {failureText === '' ? null : <Text className="text-destructive">{failureText}</Text>}
          {isRemoved ? null : (
            <>
              <Text>{texts.others}</Text>
              <Text>{texts.oldCode}</Text>
            </>
          )}
        </>
      )}
    </AppDialog>
  );
}
