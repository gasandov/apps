import { AppDialog } from '@/components/app-dialog';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';

type ConfirmActionsProps = Readonly<{
  confirmLabel: string;
  cancelLabel: string;
  /** Shows the confirm button in the destructive style, for deletes. */
  destructive?: boolean;
  /** Instead of the confirm label while it is being done. Presses on it do nothing then. */
  busyLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}>;

type ConfirmDialogProps = ConfirmActionsProps &
  Readonly<{
    visible: boolean;
    title: string;
    message: string;
    /** As in `AppDialog`. */
    onClosed?: () => void;
  }>;

/** The two buttons of a confirmation, also for a dialog that asks inside its own card. */
export function ConfirmActions({
  confirmLabel,
  cancelLabel,
  destructive = false,
  busyLabel,
  onConfirm,
  onCancel,
}: ConfirmActionsProps) {
  const isBusy = busyLabel !== undefined;
  return (
    // They wrap and shrink, so that large text doesn't leave the card.
    <HStack space="md" className="flex-wrap justify-end">
      <Button variant="outline" className="min-h-12 shrink" onPress={onCancel}>
        <ButtonText className="shrink text-center">{cancelLabel}</ButtonText>
      </Button>
      <Button
        variant={destructive ? 'destructive' : 'default'}
        className={`min-h-12 shrink ${isBusy ? 'opacity-40' : ''}`}
        // Not really disabled while busy: it would lose the focus.
        aria-disabled={isBusy}
        aria-busy={isBusy}
        onPress={isBusy ? undefined : onConfirm}
      >
        <ButtonText className="shrink text-center">{busyLabel ?? confirmLabel}</ButtonText>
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
  onClosed,
}: ConfirmDialogProps) {
  return (
    <AppDialog
      visible={visible}
      title={title}
      role="alertdialog"
      className="max-w-sm"
      onRequestClose={onCancel}
      onBackdropPress={onCancel}
      onClosed={onClosed}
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
