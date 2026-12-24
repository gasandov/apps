import { SelectField } from '@/components/select-field';
import { es } from '@/i18n/es';
import { UNIT_CODES, type UnitCode } from '@apps/shared';

type UnitPickerProps = Readonly<{
  value: UnitCode | null;
  /** The typed quantity, to show singular labels for 1 or less ("taza", not "tazas"). */
  quantity: number | null;
  /** Screen reader label that says which ingredient it is for. */
  label: string;
  onChange: (unit: UnitCode | null) => void;
}>;

const OPTIONS: readonly (UnitCode | null)[] = [null, ...UNIT_CODES];

/** A dropdown with the units (decision 0012 codes), with "Sin unidad" first. */
export function UnitPicker({ value, quantity, label, onChange }: UnitPickerProps) {
  const form = quantity !== null && quantity > 0 && quantity <= 1 ? 'one' : 'other';
  return (
    <SelectField
      label={es.recipeForm.unit}
      accessibleLabel={label}
      options={OPTIONS.map((unit) => ({
        value: unit,
        label: unit === null ? es.recipeForm.noUnit : es.units[unit][form],
      }))}
      value={value}
      onChange={onChange}
    />
  );
}
