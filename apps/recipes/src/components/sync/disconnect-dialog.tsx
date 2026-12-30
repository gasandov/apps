import { useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { ConfirmActions } from '@/components/confirm-dialog';
import { FieldError } from '@/components/recipes/form-field';
import { MissingPhotos } from '@/components/recipes/missing-photos';
import { PreviousPhotosNote } from '@/components/recipes/previous-photos-note';
import { DialogButton } from '@/components/sync/dialog-button';
import { SyncCode } from '@/components/sync/sync-code';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { appMembership } from '@/lib/sync/app-membership';
import { textOfSyncError } from '@/lib/sync/sync-view';

export type Leaving = Readonly<{
  /**
   * `member` shows the code, as it may be the only copy. `codeInDoubt` is a member that may have no
   * code that works, so it offers a new one first. So do the two that have none: `noCodeButGoogle`
   * got in with the account that the space has, and `noCode` may have no way back.
   */
  reason:
    | 'member'
    | 'codeInDoubt'
    | 'noCode'
    | 'noCodeButGoogle'
    | 'revoked'
    | 'spaceDeleted'
    | 'unreadable';
  /** The code to save first, if it is known to be good. */
  code?: string;
}>;

type DisconnectDialogProps = Readonly<{
  visible: boolean;
  leaving: Leaving;
  /** Instead of leaving, the person wants a new code. */
  onReplaceCode: () => void;
  /** This device has left. */
  onLeft: () => void;
  onClose: () => void;
  onClosed: () => void;
}>;

/** Before this device leaves its space, which works without a network too. */
export function DisconnectDialog({
  visible,
  leaving,
  onReplaceCode,
  onLeft,
  onClose,
  onClosed,
}: DisconnectDialogProps) {
  const strings = es.sync;
  const texts = strings.disconnectDialog;
  // While it closes it still shows, and by then the device has left.
  const [shown, setShown] = useState(leaving);
  if (visible && (shown.reason !== leaving.reason || shown.code !== leaving.code)) {
    setShown(leaving);
  }
  const { reason, code } = shown;
  const hasNoCode = reason === 'noCode' || reason === 'noCodeButGoogle';
  const needsCode = reason === 'codeInDoubt' || hasNoCode;

  function message(): string {
    if (hasNoCode) return texts.messageWithoutCode;
    return reason === 'member' || reason === 'codeInDoubt' ? texts.message : texts[reason];
  }
  const [error, setError] = useState<'storage' | 'busy'>();

  async function disconnect() {
    setError(undefined);
    let hasLeft = false;
    const leave = () => {
      if (!hasLeft && appMembership.getState().status === 'none') {
        hasLeft = true;
        onLeft();
      }
    };
    // The device leaves before the server answers, which may take a while and changes nothing here.
    const stopWatching = appMembership.watch(leave);
    const answer = await appMembership.disconnect();
    stopWatching();
    leave(); // Another tab may have left first.
    if ('error' in answer) {
      setError(answer.error);
    }
  }

  function close() {
    setError(undefined);
    onClose();
  }

  return (
    <AppDialog
      visible={visible}
      title={texts.title}
      role="alertdialog"
      onRequestClose={close}
      onBackdropPress={close}
      onClosed={onClosed}
      footer={
        <ConfirmActions
          confirmLabel={texts.confirm}
          cancelLabel={strings.cancel}
          destructive
          onConfirm={() => void disconnect()}
          onCancel={close}
        />
      }
    >
      {/* First, so that it is in view on any screen. */}
      {needsCode ? (
        <>
          <Text bold>{texts[reason]}</Text>
          <DialogButton
            label={strings.replaceCode}
            onPress={() => {
              close();
              onReplaceCode();
            }}
          />
        </>
      ) : null}
      {/* The others can't download anything any more. */}
      {reason === 'member' || needsCode ? (
        <>
          <MissingPhotos before="leave" />
          <PreviousPhotosNote before="leave" />
        </>
      ) : null}
      <Text>{message()}</Text>
      {reason === 'member' ? <Text bold>{texts.saveCode}</Text> : null}
      {code === undefined ? null : <SyncCode code={code} />}
      <FieldError
        message={error === undefined ? undefined : textOfSyncError(error, Platform.OS === 'web')}
      />
    </AppDialog>
  );
}
