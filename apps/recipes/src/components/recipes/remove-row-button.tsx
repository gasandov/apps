import { Icon } from '@/components/icon';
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
      // h-11 w-11, not size-11: the Button's own h-fit would win over size-11 and halve the height.
      className="h-11 w-11 rounded-full p-0"
      accessibilityLabel={label}
      onPress={onPress}
    >
      <Icon
        name="trash-can"
        outline
        size={20}
        colorClassName="accent-destructive"
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
    </Button>
  );
}
