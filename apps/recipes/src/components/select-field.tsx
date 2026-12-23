import { Icon } from '@/components/icon';
import {
  Select,
  SelectBackdrop,
  SelectContent,
  SelectDragIndicator,
  SelectDragIndicatorWrapper,
  SelectInput,
  SelectItem,
  SelectPortal,
  SelectScrollView,
  SelectTrigger,
} from '@/components/ui/select';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';

export type SelectOption<T> = Readonly<{ value: T; label: string }>;

type SelectFieldProps<T> = Readonly<{
  label: string;
  /** Screen reader label when it must say more than `label` (e.g. which row). */
  accessibleLabel?: string;
  /** Every choice, the "none" one included; the first shows if `value` matches none. */
  options: readonly SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Layout classes for the field's wrapper, e.g. `flex-1`. */
  className?: string;
}>;

/**
 * A labeled dropdown: the browser's own list on web, a sheet from the bottom on
 * phones. Choices are matched by position, so a value can be anything,
 * null included.
 */
export function SelectField<T>({
  label,
  accessibleLabel = label,
  options,
  value,
  onChange,
  className,
}: SelectFieldProps<T>) {
  const selected = Math.max(
    options.findIndex((option) => option.value === value),
    0,
  );
  const selectedLabel = options[selected]?.label ?? '';
  return (
    <VStack space="xs" className={className}>
      <Text size="sm" bold>
        {label}
      </Text>
      <Select
        selectedValue={String(selected)}
        onValueChange={(position) => {
          const option = options[Number(position)];
          if (option !== undefined) {
            onChange(option.value);
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="min-h-11 justify-between rounded-md pr-3"
          accessibilityLabel={`${accessibleLabel}: ${selectedLabel}`}
        >
          <SelectInput
            className="min-w-0 flex-1"
            // On web this names the list for screen readers.
            placeholder={accessibleLabel}
            // Not Select's own copy, which goes stale when the value changes from outside.
            value={selectedLabel}
          />
          <Icon name="chevron-down" size={14} colorClassName="accent-muted-foreground" />
        </SelectTrigger>
        {/* A real modal on phones, so screen readers stay in the open list. */}
        <SelectPortal useRNModal>
          <SelectBackdrop />
          <SelectContent className="max-h-[70%]">
            <SelectDragIndicatorWrapper>
              <SelectDragIndicator />
            </SelectDragIndicatorWrapper>
            <SelectScrollView>
              {options.map((option, index) => (
                <SelectItem
                  key={`${index}-${option.label}`}
                  label={option.label}
                  value={String(index)}
                  // Select marks the choice only by color.
                  role="radio"
                  aria-checked={index === selected}
                />
              ))}
            </SelectScrollView>
          </SelectContent>
        </SelectPortal>
      </Select>
    </VStack>
  );
}
