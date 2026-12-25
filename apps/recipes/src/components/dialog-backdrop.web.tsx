type DialogBackdropProps = Readonly<{ onPress?: () => void }>;

/**
 * Web: a plain element, because a `Pressable` always takes the keyboard focus here, and being
 * first in the dialog it would get it on opening.
 */
export function DialogBackdrop({ onPress }: DialogBackdropProps) {
  return <div className="absolute inset-0 bg-black/50" aria-hidden onClick={onPress} />;
}
