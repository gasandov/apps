import { View } from 'react-native';

import { CollapsibleRow } from '@/components/recipes/collapsible-row';
import { FieldError, FormField } from '@/components/recipes/form-field';
import { UnitPicker } from '@/components/recipes/unit-picker';
import { es } from '@/i18n/es';
import { parseQuantity } from '@/lib/parse-quantity';
import { type IngredientDraft, ingredientSummary } from '@/lib/recipe-draft';

const FIELD_CLASS = 'w-full p-1.5 md:w-1/2';

type IngredientRowProps = Readonly<{
  row: IngredientDraft;
  /** 1-based, as the user counts rows. */
  position: number;
  error: string | undefined;
  open: boolean;
  onToggle: () => void;
  onChange: (row: IngredientDraft) => void;
  onRemove: () => void;
}>;

/** One ingredient in the recipe form: name, unit (or "Al gusto"), quantity and note. */
export function IngredientRow({
  row,
  position,
  error,
  open,
  onToggle,
  onChange,
  onRemove,
}: IngredientRowProps) {
  const form = es.recipeForm;
  return (
    <CollapsibleRow
      title={form.ingredientNumber(position)}
      summary={ingredientSummary(row)}
      open={open}
      onToggle={onToggle}
      removeLabel={form.removeIngredient(position)}
      onRemove={onRemove}
      footer={<FieldError message={error} />}
    >
      {/* Two fields per row on wide windows, one on phones. */}
      <View className="-m-1.5 flex-row flex-wrap items-start">
        <FormField
          className={FIELD_CLASS}
          label={form.ingredientName}
          accessibleLabel={form.ingredientNameOf(position)}
          value={row.name}
          onChangeText={(name) => onChange({ ...row, name })}
        />
        <View className={FIELD_CLASS}>
          <UnitPicker
            value={row.toTaste ? 'toTaste' : row.unit}
            quantity={parseQuantity(row.quantity)}
            label={form.unitOf(position)}
            onChange={(choice) =>
              onChange(
                choice === 'toTaste'
                  ? { ...row, unit: null, toTaste: true }
                  : { ...row, unit: choice, toTaste: false },
              )
            }
          />
        </View>
        {row.toTaste || row.unit === null ? null : (
          <FormField
            className={FIELD_CLASS}
            label={form.quantity}
            accessibleLabel={form.quantityOf(position)}
            value={row.quantity}
            onChangeText={(quantity) => onChange({ ...row, quantity })}
            keyboardType="decimal-pad"
          />
        )}
        <FormField
          className={FIELD_CLASS}
          label={form.note}
          accessibleLabel={form.noteOf(position)}
          value={row.note}
          placeholder={form.notePlaceholder}
          onChangeText={(note) => onChange({ ...row, note })}
        />
      </View>
    </CollapsibleRow>
  );
}
