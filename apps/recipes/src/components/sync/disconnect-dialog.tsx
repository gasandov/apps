import { useState } from 'react';

import { AppDialog } from '@/components/app-dialog';
import { ConfirmActions } from '@/components/confirm-dialog';
import { FieldError } from '@/components/recipes/form-field';
import { SyncCode } from '@/components/sync/sync-code';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { appMembership } from '@/lib/sync/app-membership';

type DisconnectDialogProps = Readonly<{
  visible: boolean;
  /** `member` shows the code, as it may be the only copy. */
  reason: 'member' | 'revoked' | 'unreadable';
  /** The code to save first, if it is known to be good. */
  code: string | undefined;
  /** This device has left. */
  onLeft: () => void;
  onClose: () => void;
}>;

/** Before this device leaves its space, which works without a network too. */
export function DisconnectDialog({
  visible,
  reason,
  code,
  onLeft,
  onClose,
}: DisconnectDialogProps) {
  const strings = es.sync;
  const texts = strings.disconnectDialog;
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
      <Text>{reason === 'member' ? texts.message : texts[reason]}</Text>
      {reason === 'member' ? <Text bold>{texts.saveCode}</Text> : null}
      {code === undefined ? null : <SyncCode code={code} />}
      <FieldError message={error === undefined ? undefined : strings.errors[error]} />
    </AppDialog>
  );
}
