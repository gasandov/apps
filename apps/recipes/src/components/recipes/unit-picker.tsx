import { ScrollView } from 'react-native';

import { Button, ButtonText } from '@/components/ui/button';
import { es } from '@/i18n/es';
import { UNIT_CODES, type UnitCode } from '@apps/shared';

type UnitPickerProps = Readonly<{
  value: UnitCode | null;
  /** The typed quantity, to show singular labels for 1 or less ("taza", not "tazas"). */
  quantity: number | null;
  label: string;
  onChange: (unit: UnitCode | null) => void;
}>;

const OPTIONS: readonly (UnitCode | null)[] = [null, ...UNIT_CODES];

/** A scrolling row of unit chips (decision 0012 codes), with "Sin unidad" first. */
export function UnitPicker({ value, quantity, label, onChange }: UnitPickerProps) {
  const singular = quantity !== null && quantity > 0 && quantity <= 1;
  return (
    <ScrollView
      horizontal
      className="grow-0"
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      contentContainerClassName="gap-2"
    >
      {OPTIONS.map((unit) => {
        const selected = unit === value;
        let text: string = es.recipeForm.noUnit;
        if (unit !== null) {
          text = singular ? es.units[unit].one : es.units[unit].other;
        }
        return (
          <Button
            key={unit ?? 'none'}
            size="sm"
            variant={selected ? 'default' : 'outline'}
            className="min-h-11"
            // gluestack's Button reads `role`; it ignores accessibilityRole and forces "button".
            role="radio"
            aria-checked={selected}
            onPress={() => onChange(unit)}
          >
            <ButtonText>{text}</ButtonText>
          </Button>
        );
      })}
    </ScrollView>
  );
}
