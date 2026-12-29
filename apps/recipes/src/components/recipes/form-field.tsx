import { use } from 'react';

import { TextField, type TextFieldProps } from '@/components/fields/text-field';
import { FormLockContext } from '@/components/recipes/form-lock';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';

type FormFieldProps = Readonly<
  Omit<TextFieldProps, 'aria-label' | 'accessibilityHint' | 'isInvalid' | 'icon' | 'className'> & {
    label: string;
    /** Screen reader label when it must say more than `label` (e.g. which row). */
    accessibleLabel?: string;
    /** Spanish error shown under the field; the field is marked invalid while set. */
    error?: string;
    hint?: string;
    /** Layout classes for the field's wrapper, e.g. `flex-1` inside an HStack. */
    className?: string;
  }
>;

/** A labelled text field with an optional hint and an error message under it. */
export function FormField({
  label,
  accessibleLabel,
  error,
  hint,
  className,
  ...field
}: FormFieldProps) {
  const isLocked = use(FormLockContext);
  const invalid = error !== undefined;
  return (
    <VStack space="xs" className={className}>
      <Text size="sm" bold>
        {label}
      </Text>
      <TextField
        editable={!isLocked}
        {...field}
        isInvalid={invalid}
        aria-label={accessibleLabel ?? label}
        accessibilityHint={invalid ? error : hint}
      />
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
export function FieldError({ message }: Readonly<{ message?: string }>) {
  if (message === undefined) {
    return null;
  }
  return (
    <Text size="sm" className="text-destructive" aria-live="polite">
      {message}
    </Text>
  );
}
