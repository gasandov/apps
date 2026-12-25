import { AppDialog } from '@/components/app-dialog';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';

type ConfirmDialogProps = Readonly<{
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  /** Shows the confirm button in the destructive style, for deletes. */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}>;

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
  destructive = false,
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
        <HStack space="md" className="justify-end">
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
      }
    >
      <Text>{message}</Text>
    </AppDialog>
  );
}
