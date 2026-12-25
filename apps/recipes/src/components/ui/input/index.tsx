'use client';
import React from 'react';
import { createInput } from '@gluestack-ui/core/input/creator';
import { View, Pressable, TextInput } from 'react-native';
import { tva, withStyleContext, type VariantProps } from '@gluestack-ui/utils/nativewind-utils';
import { withUniwind } from 'uniwind';
import { UIIcon } from '@gluestack-ui/core/icon/creator';
import { FIELD_HEIGHT_CLASS, MULTILINE_FIELD_HEIGHT_CLASS } from '@/components/ui/field-height';

const SCOPE = 'INPUT';

const StyledUIIcon = withUniwind(UIIcon);

const UIInput = createInput({
  Root: withStyleContext(View, SCOPE),
  Icon: StyledUIIcon,
  Slot: Pressable,
  Input: TextInput,
});

const inputStyle = tva({
  base: 'w-full flex-row items-center rounded-lg border border-border  dark:bg-input/30 bg-transparent shadow-xs transition-[color,box-shadow] overflow-hidden data-[focus=true]:outline-none data-[focus=true]:border-ring dark:data-[focus=true]:border-ring data-[focus=true]:web:ring-[3px] data-[focus=true]:web:ring-ring/50 data-[invalid=true]:border-destructive/40 dark:data-[invalid=true]:border-destructive/40 data-[invalid=true]:web:ring-destructive/20 dark:data-[invalid=true]:web:ring-destructive/40 data-[disabled=true]:pointer-events-none data-[disabled=true]:cursor-not-allowed data-[disabled=true]:opacity-50',
  variants: {
    multiline: {
      true: MULTILINE_FIELD_HEIGHT_CLASS,
      false: FIELD_HEIGHT_CLASS,
    },
  },
});

const inputIconStyle = tva({
  base: 'justify-center items-center text-muted-foreground fill-none h-4 w-4',
});

const inputSlotStyle = tva({
  base: 'justify-center items-center web:disabled:cursor-not-allowed',
});

// It fills the whole box, side padding included, so a tap anywhere in the box reaches it.
const inputFieldStyle = tva({
  base: 'flex-1 self-stretch px-3 text-foreground text-sm md:text-sm py-1 web:outline-none ios:leading-[0px] web:cursor-text web:data-[disabled=true]:cursor-not-allowed',
});

type IInputProps = Readonly<
  React.ComponentProps<typeof UIInput> &
    VariantProps<typeof inputStyle> & { readonly className?: string }
>;
const Input = React.forwardRef<React.ComponentRef<typeof UIInput>, IInputProps>(function Input(
  { className, multiline = false, ...props },
  ref,
) {
  return (
    <UIInput
      ref={ref}
      {...props}
      className={inputStyle({ multiline, class: className })}
      context={{}}
    />
  );
});

type IInputIconProps = Readonly<
  React.ComponentProps<typeof UIInput.Icon> &
    VariantProps<typeof inputIconStyle> & {
      readonly className?: string;
      readonly height?: number;
      readonly width?: number;
    }
>;

const InputIcon = React.forwardRef<React.ComponentRef<typeof UIInput.Icon>, IInputIconProps>(
  function InputIcon({ className, ...props }, ref) {
    return <UIInput.Icon ref={ref} {...props} className={inputIconStyle({ class: className })} />;
  },
);

type IInputSlotProps = Readonly<
  React.ComponentProps<typeof UIInput.Slot> &
    VariantProps<typeof inputSlotStyle> & { readonly className?: string }
>;

const InputSlot = React.forwardRef<React.ComponentRef<typeof UIInput.Slot>, IInputSlotProps>(
  function InputSlot({ className, ...props }, ref) {
    return (
      <UIInput.Slot
        ref={ref}
        {...props}
        className={inputSlotStyle({
          class: className,
        })}
      />
    );
  },
);

type IInputFieldProps = Readonly<
  React.ComponentProps<typeof UIInput.Input> &
    VariantProps<typeof inputFieldStyle> & { readonly className?: string }
>;

const InputField = React.forwardRef<React.ComponentRef<typeof UIInput.Input>, IInputFieldProps>(
  function InputField({ className, ...props }, ref) {
    return (
      <UIInput.Input
        ref={ref}
        {...props}
        placeholderTextColorClassName="accent-muted-foreground"
        className={inputFieldStyle({
          class: className,
        })}
      />
    );
  },
);

Input.displayName = 'Input';
InputIcon.displayName = 'InputIcon';
InputSlot.displayName = 'InputSlot';
InputField.displayName = 'InputField';

export { Input, InputField, InputIcon, InputSlot };
