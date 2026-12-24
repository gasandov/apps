import type { KeyboardTypeOptions } from 'react-native';

import { Input, InputField } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';

type FormFieldProps = Readonly<{
  label: string;
  /** Screen reader label when it must say more than `label` (e.g. which row). */
  accessibleLabel?: string;
  value: string;
  onChangeText: (text: string) => void;
  /** Spanish error shown under the field; the field is marked invalid while set. */
  error?: string;
  hint?: string;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  multiline?: boolean;
  /** Layout classes for the field's wrapper, e.g. `flex-1` inside an HStack. */
  className?: string;
}>;

/** A labelled text field with an optional hint and an error message under it. */
export function FormField({
  label,
  accessibleLabel,
  value,
  onChangeText,
  error,
  hint,
  placeholder,
  keyboardType,
  multiline = false,
  className,
}: FormFieldProps) {
  const invalid = error !== undefined;
  return (
    <VStack space="xs" className={className}>
      <Text size="sm" bold>
        {label}
      </Text>
      <Input isInvalid={invalid} className={multiline ? 'min-h-20' : 'min-h-11'}>
        <InputField
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          // gluestack reads `aria-label` (it defaults to "Input Field"), not accessibilityLabel.
          aria-label={accessibleLabel ?? label}
          accessibilityHint={invalid ? error : hint}
          keyboardType={keyboardType}
          multiline={multiline}
          textAlignVertical={multiline ? 'top' : undefined}
        />
      </Input>
      {hint === undefined || invalid ? null : (
        <Text size="sm" className="text-muted-foreground">
          {hint}
        </Text>
      )}
      <FieldError message={error} />
    </VStack>
  );
}

/** A Spanish error message under a field, read out by screen readers when it appears. */
export function FieldError({ message }: Readonly<{ message: string | undefined }>) {
  if (message === undefined) {
    return null;
  }
  return (
    <Text size="sm" className="text-destructive" aria-live="polite">
      {message}
    </Text>
  );
}
