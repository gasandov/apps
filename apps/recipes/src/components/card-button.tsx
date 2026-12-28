import { Button, ButtonText } from '@/components/ui/button';

type CardButtonProps = Readonly<{
  label: string;
  /** For screen readers, when several buttons have the same label. */
  spokenLabel?: string;
  onPress: () => void;
  isMain?: boolean;
  isExpanded?: boolean;
}>;

/** A button of a card in Ajustes. */
export function CardButton({
  label,
  spokenLabel,
  onPress,
  isMain = false,
  isExpanded,
}: CardButtonProps) {
  return (
    <Button
      variant={isMain ? 'default' : 'outline'}
      className="min-h-12 shrink"
      aria-label={spokenLabel}
      aria-expanded={isExpanded}
      onPress={onPress}
    >
      {/* Shrinks, so that large text wraps instead of leaving the card. */}
      <ButtonText className="shrink text-center">{label}</ButtonText>
    </Button>
  );
}
