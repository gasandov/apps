import { View } from 'react-native';

import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';

type PagerProps = Readonly<{
  /** The page shown, from 1. */
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
}>;

/** "Anterior", "Página 2 de 12" and "Siguiente" under a list; nothing when it fits on one page. */
export function Pager({ page, pageCount, onChange }: PagerProps) {
  if (pageCount <= 1) {
    return null;
  }
  return (
    <HStack
      space="sm"
      role="group"
      aria-label={es.pager.label}
      className="items-center justify-between"
    >
      <Button
        variant="outline"
        className="min-h-11"
        isDisabled={page <= 1}
        onPress={() => onChange(page - 1)}
      >
        <ButtonText>{es.pager.previous}</ButtonText>
      </Button>
      {/* On a View: React Native's Text ignores aria-live on Android. */}
      <View aria-live="polite" className="flex-1">
        <Text size="sm" className="text-center text-muted-foreground">
          {es.pager.position(page, pageCount)}
        </Text>
      </View>
      <Button
        variant="outline"
        className="min-h-11"
        isDisabled={page >= pageCount}
        onPress={() => onChange(page + 1)}
      >
        <ButtonText>{es.pager.next}</ButtonText>
      </Button>
    </HStack>
  );
}
