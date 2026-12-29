import { use } from 'react';

import { SelectField } from '@/components/fields/select-field';
import { FormLockContext } from '@/components/recipes/form-lock';
import { es } from '@/i18n/es';
import { UNIT_CODES, type UnitCode } from '@apps/shared';

/** What the dropdown holds: a unit, or "Al gusto" (no amount). */
export type UnitChoice = UnitCode | 'toTaste';

type UnitPickerProps = Readonly<{
  /** Null until the user chooses. */
  value: UnitChoice | null;
  /** The typed quantity, to show singular labels for 1 or less ("taza", not "tazas"). */
  quantity: number | null;
  /** Screen reader label that says which ingredient it is for. */
  label: string;
  onChange: (choice: UnitChoice) => void;
}>;

const OPTIONS: readonly UnitChoice[] = ['toTaste', ...UNIT_CODES];

/** A dropdown with "Al gusto" and the units (decision 0012 codes). */
export function UnitPicker({ value, quantity, label, onChange }: UnitPickerProps) {
  const form = quantity !== null && quantity > 0 && quantity <= 1 ? 'one' : 'other';
  return (
    <SelectField<UnitChoice>
      label={es.recipeForm.unit}
      accessibleLabel={label}
      placeholder={es.recipeForm.chooseUnit}
      options={OPTIONS.map((unit) => ({
        value: unit,
        label: unit === 'toTaste' ? es.recipeForm.toTaste : es.units[unit][form],
      }))}
      value={value}
      isDisabled={use(FormLockContext)}
      onChange={onChange}
    />
  );
}
