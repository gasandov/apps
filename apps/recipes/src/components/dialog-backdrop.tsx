import { Pressable } from 'react-native';

type DialogBackdropProps = Readonly<{ onPress?: () => void }>;

/** The dimmed area behind a dialog. Screen readers skip it: they have the dialog's own buttons. */
export function DialogBackdrop({ onPress }: DialogBackdropProps) {
  return (
    <Pressable
      className="absolute inset-0 bg-black/50"
      accessible={false}
      importantForAccessibility="no"
      aria-hidden
      onPress={onPress}
    />
  );
}
