import { ScrollView, View } from 'react-native';

import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

export type ChipOption<T> = Readonly<{
  value: T;
  label: string;
  /** What screen readers say, when the label is shortened (e.g. "Mié 16"). */
  accessibilityLabel?: string;
}>;

type ChoiceChipsProps<T> = Readonly<{
  label: string;
  options: readonly ChipOption<T>[];
  /** Null when no option is chosen ("Cualquiera"). */
  value: T | null;
  onChange: (value: T | null) => void;
  /** Shows "Cualquiera" first, to choose no option. True by default. */
  allowAny?: boolean;
  /** Wraps the chips onto more lines instead of scrolling sideways, so every option shows. */
  wrap?: boolean;
}>;

/** A labeled, scrolling row of single-choice chips, with "Cualquiera" first unless turned off. */
export function ChoiceChips<T extends string | number>({
  label,
  options,
  value,
  onChange,
  allowAny = true,
  wrap = false,
}: ChoiceChipsProps<T>) {
  const all: readonly ChipOption<T | null>[] = allowAny
    ? [{ value: null, label: es.recipeFilters.any }, ...options]
    : options;
  const chips = all.map((option, index) => {
    const selected = option.value === value;
    return (
      <Button
        // Index first: a user's cuisine could be spelled like the "any" chip.
        key={`${index}-${option.label}`}
        size="sm"
        variant={selected ? 'default' : 'outline'}
        className="min-h-11 min-w-11"
        // gluestack's Button reads `role`; it ignores accessibilityRole and forces "button".
        role="radio"
        aria-checked={selected}
        aria-label={option.accessibilityLabel}
        onPress={() => onChange(option.value)}
      >
        <ButtonText>{option.label}</ButtonText>
      </Button>
    );
  });
  return (
    <VStack space="xs">
      <Text bold>{label}</Text>
      {wrap ? (
        <View role="radiogroup" aria-label={label} className="flex-row flex-wrap gap-2">
          {chips}
        </View>
      ) : (
        <ScrollView
          horizontal
          className="grow-0"
          showsHorizontalScrollIndicator={false}
          accessibilityRole="radiogroup"
          accessibilityLabel={label}
          contentContainerClassName="gap-2"
        >
          {chips}
        </ScrollView>
      )}
    </VStack>
  );
}
