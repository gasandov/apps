import { ThemedIonicons } from '@/components/themed-icon';
import { Button } from '@/components/ui/button';

type RemoveRowButtonProps = Readonly<{
  /** What screen readers say, e.g. "Quitar ingrediente 2". */
  label: string;
  onPress: () => void;
}>;

/** An icon-only trash button that removes one row (ingredient or step) of the recipe form. */
export function RemoveRowButton({ label, onPress }: RemoveRowButtonProps) {
  return (
    <Button
      variant="ghost"
      className="size-11 rounded-full p-0"
      accessibilityLabel={label}
      onPress={onPress}
    >
      <ThemedIonicons
        name="trash-outline"
        size={20}
        colorClassName="accent-destructive"
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </Button>
  );
}
