import { useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { ConfirmActions } from '@/components/confirm-dialog';
import { FieldError } from '@/components/recipes/form-field';
import { DialogButton } from '@/components/sync/dialog-button';
import { SyncCode } from '@/components/sync/sync-code';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { appMembership } from '@/lib/sync/app-membership';
import { textOfSyncError } from '@/lib/sync/sync-view';

export type Leaving = Readonly<{
  /**
   * `member` shows the code, as it may be the only copy. `codeInDoubt` is a member that may have no
   * code that works, so it offers a new one first.
   */
  reason: 'member' | 'codeInDoubt' | 'revoked' | 'unreadable';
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
  const isConnected = reason === 'member' || reason === 'codeInDoubt';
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
        <VStack space="md">
          {reason === 'codeInDoubt' ? (
            <DialogButton
              label={strings.replaceCode}
              onPress={() => {
                close();
                onReplaceCode();
              }}
            />
          ) : null}
          <ConfirmActions
            confirmLabel={texts.confirm}
            cancelLabel={strings.cancel}
            destructive
            onConfirm={() => void disconnect()}
            onCancel={close}
          />
        </VStack>
      }
    >
      {/* First, so that it is in view on any screen. */}
      {reason === 'codeInDoubt' ? <Text bold>{texts.codeInDoubt}</Text> : null}
      <Text>{isConnected ? texts.message : texts[reason]}</Text>
      {reason === 'member' ? <Text bold>{texts.saveCode}</Text> : null}
      {code === undefined ? null : <SyncCode code={code} />}
      <FieldError
        message={error === undefined ? undefined : textOfSyncError(error, Platform.OS === 'web')}
      />
    </AppDialog>
  );
}
