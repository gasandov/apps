import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';

type HeaderIconButtonProps = Readonly<
  ComponentProps<typeof Button> & {
    /** Spoken label; the button shows only its icon (the children). */
    label: string;
  }
>;

/** A round icon-only button for a screen's header actions, so all screens look the same. */
export function HeaderIconButton({ label, ...props }: HeaderIconButtonProps) {
  return (
    <Button
      variant="outline"
      className="h-11 w-11 rounded-full p-0"
      accessibilityLabel={label}
      {...props}
    />
  );
}
