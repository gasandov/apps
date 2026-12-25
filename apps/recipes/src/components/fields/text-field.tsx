import type { ComponentProps } from 'react';
import { View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Input, InputField } from '@/components/ui/input';

export type TextFieldProps = Readonly<
  Omit<
    ComponentProps<typeof InputField>,
    'aria-label' | 'className' | 'placeholderTextColorClassName' | 'textAlignVertical'
  > & {
    /** gluestack reads `aria-label` (it defaults to "Input Field"), not accessibilityLabel. */
    'aria-label': string;
    isInvalid?: boolean;
    /** Drawn at the start of the field. */
    icon?: IconName;
    /** Layout classes for the box, e.g. `flex-1` beside a button. */
    className?: string;
  }
>;

/**
 * The app's text field, on top of the generic Input. Heights are the `field` tokens of
 * global.css, as minimums, so large text is never cut. They are marked `!` because
 * tailwind-merge doesn't know them and would leave Input's own minimum in place too.
 */
export function TextField({
  multiline = false,
  isInvalid,
  icon,
  className = '',
  ...props
}: TextFieldProps) {
  return (
    <Input
      isInvalid={isInvalid}
      className={`gap-0 rounded-lg px-0 ${multiline ? 'min-h-field-multiline!' : 'min-h-field!'} ${className}`}
    >
      {icon === undefined ? null : (
        // Over the field, so a tap on the icon also reaches the field.
        <View className="pointer-events-none absolute left-3">
          <Icon name={icon} size={20} colorClassName="accent-muted-foreground" />
        </View>
      )}
      <InputField
        {...props}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : undefined}
        placeholderTextColorClassName="accent-muted-foreground"
        // Fills the whole box, side padding included, so a tap anywhere in it works.
        className={`h-auto self-stretch ${icon === undefined ? 'px-3' : 'pl-10 pr-3'}`}
      />
    </Input>
  );
}
