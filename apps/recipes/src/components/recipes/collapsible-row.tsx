import type { ReactNode } from 'react';

import { Icon } from '@/components/icon';
import { RemoveRowButton } from '@/components/recipes/remove-row-button';
import { HStack } from '@/components/ui/hstack';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';

type CollapsibleRowProps = Readonly<{
  /** e.g. "Ingrediente 2". */
  title: string;
  /** What the row holds, shown while it is closed. */
  summary: string;
  open: boolean;
  onToggle: () => void;
  /** What screen readers say for the trash button, e.g. "Quitar ingrediente 2". */
  removeLabel: string;
  onRemove: () => void;
  /** The row's fields, shown while it is open. */
  children: ReactNode;
  /** Shown open or closed, for errors. */
  footer?: ReactNode;
}>;

/** One row of the recipe form that closes to a single line, so long recipes are quick to scroll. */
export function CollapsibleRow({
  title,
  summary,
  open,
  onToggle,
  removeLabel,
  onRemove,
  children,
  footer,
}: CollapsibleRowProps) {
  const closedSummary = open ? '' : summary;
  return (
    <VStack space="sm" className="rounded-md border border-border p-3">
      <HStack space="sm" className="items-center">
        <Pressable
          role="button"
          aria-expanded={open}
          accessibilityLabel={closedSummary === '' ? title : `${title}: ${closedSummary}`}
          onPress={onToggle}
          className="min-h-11 flex-1 flex-row items-center gap-3 web:focus-visible:ring-2 web:focus-visible:ring-primary"
        >
          <Icon
            name={open ? 'chevron-up' : 'chevron-down'}
            size={14}
            colorClassName="accent-muted-foreground"
          />
          <VStack className="flex-1">
            <Text bold>{title}</Text>
            {closedSummary === '' ? null : (
              <Text size="sm" className="line-clamp-1 text-muted-foreground">
                {closedSummary}
              </Text>
            )}
          </VStack>
        </Pressable>
        <RemoveRowButton label={removeLabel} onPress={onRemove} />
      </HStack>
      {open ? children : null}
      {footer}
    </VStack>
  );
}
