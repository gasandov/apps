import type { ComponentProps } from 'react';

import { Button } from '@/components/ui/button';

/** A button beside a field, as tall as the field. */
export function FieldButton({
  className = '',
  ...props
}: Readonly<Omit<ComponentProps<typeof Button>, 'size'>>) {
  return <Button {...props} className={`min-h-field ${className}`} />;
}
