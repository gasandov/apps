import { Button, ButtonText } from '@/components/ui/button';

type DialogButtonProps = Readonly<{
  label: string;
  /** Instead of the label while something is being asked. Presses do nothing then. */
  busyLabel?: string;
  onPress: () => void;
}>;

/** The main button of a sync dialog. While busy it isn't really disabled: it would lose the focus. */
export function DialogButton({ label, busyLabel, onPress }: DialogButtonProps) {
  const isBusy = busyLabel !== undefined;
  return (
    <Button
      className={`min-h-12 ${isBusy ? 'opacity-40' : ''}`}
      aria-disabled={isBusy}
      aria-busy={isBusy}
      onPress={isBusy ? undefined : onPress}
    >
      <ButtonText className="shrink text-center">{busyLabel ?? label}</ButtonText>
    </Button>
  );
}
