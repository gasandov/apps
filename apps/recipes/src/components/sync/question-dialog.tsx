import { type PropsWithChildren, useState } from 'react';
import { Platform } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { ConfirmActions } from '@/components/confirm-dialog';
import { FieldError } from '@/components/recipes/form-field';
import { DialogButton } from '@/components/sync/dialog-button';
import { es } from '@/i18n/es';
import type { MembershipErrorKind } from '@/lib/sync/membership';
import { textOfSyncError } from '@/lib/sync/sync-view';

type QuestionDialogProps = Readonly<
  PropsWithChildren<{
    visible: boolean;
    title: string;
    confirmLabel: string;
    pendingLabel: string;
    destructive?: boolean;
    /** What must be done first is among the children, so there is nothing to confirm yet. */
    isBlocked?: boolean;
    /** Does what the person confirmed. Whoever opened this closes it when it sees that it is done. */
    onConfirm: () => Promise<Readonly<{ error?: MembershipErrorKind }>>;
    onClose: () => void;
    onClosed: () => void;
  }>
>;

/** A question about this device's place in its space. It says why it couldn't be done. */
export function QuestionDialog({
  visible,
  title,
  confirmLabel,
  pendingLabel,
  destructive,
  isBlocked = false,
  onConfirm,
  onClose,
  onClosed,
  children,
}: QuestionDialogProps) {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<MembershipErrorKind>();

  function close() {
    setError(undefined);
    onClose();
  }

  async function confirm() {
    setError(undefined);
    setIsPending(true);
    const answer = await onConfirm();
    setIsPending(false);
    setError(answer.error);
  }

  return (
    <AppDialog
      visible={visible}
      title={title}
      role="alertdialog"
      onRequestClose={close}
      onBackdropPress={close}
      onClosed={onClosed}
      footer={
        isBlocked ? (
          <DialogButton label={es.sync.cancel} onPress={close} />
        ) : (
          <ConfirmActions
            confirmLabel={confirmLabel}
            cancelLabel={isPending ? es.sync.close : es.sync.cancel}
            busyLabel={isPending ? pendingLabel : undefined}
            destructive={destructive}
            onConfirm={() => void confirm()}
            onCancel={close}
          />
        )
      }
    >
      {children}
      <FieldError
        message={error === undefined ? undefined : textOfSyncError(error, Platform.OS === 'web')}
      />
    </AppDialog>
  );
}
