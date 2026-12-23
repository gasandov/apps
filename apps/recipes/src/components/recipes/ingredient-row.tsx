import { CollapsibleRow } from '@/components/recipes/collapsible-row';
import { FieldError, FormField } from '@/components/recipes/form-field';
import { UnitPicker } from '@/components/recipes/unit-picker';
import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { parseQuantity } from '@/lib/parse-quantity';
import { type IngredientDraft, ingredientSummary } from '@/lib/recipe-draft';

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

/** One ingredient in the recipe form: quantity, unit, name, note and "Al gusto". */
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
      <FormField
        label={form.ingredientName}
        accessibleLabel={form.ingredientNameOf(position)}
        value={row.name}
        onChangeText={(name) => onChange({ ...row, name })}
      />
      <Button
        size="sm"
        variant={row.toTaste ? 'default' : 'outline'}
        className="min-h-11 self-start"
        // gluestack's Button reads `role`; it ignores accessibilityRole and forces "button".
        role="checkbox"
        aria-checked={row.toTaste}
        accessibilityLabel={form.toTasteOf(position)}
        onPress={() => onChange({ ...row, toTaste: !row.toTaste })}
      >
        <ButtonText>{form.toTaste}</ButtonText>
      </Button>
      {row.toTaste ? null : (
        <>
          <FormField
            label={form.quantity}
            accessibleLabel={form.quantityOf(position)}
            value={row.quantity}
            onChangeText={(quantity) => onChange({ ...row, quantity })}
            keyboardType="decimal-pad"
          />
          <Text size="sm" bold>
            {form.unit}
          </Text>
          <UnitPicker
            value={row.unit}
            quantity={parseQuantity(row.quantity)}
            label={form.unitOf(position)}
            onChange={(unit) => onChange({ ...row, unit })}
          />
        </>
      )}
      <FormField
        label={form.note}
        accessibleLabel={form.noteOf(position)}
        value={row.note}
        placeholder={form.notePlaceholder}
        onChangeText={(note) => onChange({ ...row, note })}
      />
    </CollapsibleRow>
  );
}
