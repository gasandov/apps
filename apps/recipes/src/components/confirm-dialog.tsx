import { AppDialog } from '@/components/app-dialog';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';

type ConfirmActionsProps = Readonly<{
  confirmLabel: string;
  cancelLabel: string;
  /** Shows the confirm button in the destructive style, for deletes. */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>;

type ConfirmDialogProps = ConfirmActionsProps &
  Readonly<{ visible: boolean; title: string; message: string }>;

/** The two buttons of a confirmation, also for a dialog that asks inside its own card. */
export function ConfirmActions({
  confirmLabel,
  cancelLabel,
  destructive = false,
  onConfirm,
  onCancel,
}: ConfirmActionsProps) {
  return (
    <HStack space="md" className="flex-wrap justify-end">
      <Button variant="outline" className="min-h-11" onPress={onCancel}>
        <ButtonText>{cancelLabel}</ButtonText>
      </Button>
      <Button
        variant={destructive ? 'destructive' : 'default'}
        className="min-h-11"
        onPress={onConfirm}
      >
        <ButtonText>{confirmLabel}</ButtonText>
      </Button>
    </HStack>
  );
}

/**
 * An in-app confirmation, drawn by the app on every platform (no browser
 * `confirm()` on web). Tapping outside the card or the back button cancels.
 */
export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <AppDialog
      visible={visible}
      title={title}
      role="alertdialog"
      className="max-w-sm"
      onRequestClose={onCancel}
      onBackdropPress={onCancel}
      footer={
        <ConfirmActions
          confirmLabel={confirmLabel}
          cancelLabel={cancelLabel}
          destructive={destructive}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      }
    >
      <Text>{message}</Text>
    </AppDialog>
  );
}
