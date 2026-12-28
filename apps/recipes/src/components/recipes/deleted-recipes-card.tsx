import { Link } from 'expo-router';

import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { useDeletedRecipes } from '@/store/hooks';

/** The Ajustes card that opens «Eliminadas recientemente». */
export function DeletedRecipesCard() {
  const strings = es.deletedRecipes;
  const count = useDeletedRecipes().length;
  return (
    <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
      <Heading size="lg">{strings.title}</Heading>
      <Text className="text-muted-foreground">{strings.hint}</Text>
      <Link href="/recipes/deleted" asChild>
        <Button variant="outline" className="min-h-12 shrink self-start">
          <ButtonText className="shrink text-center">{strings.open(count)}</ButtonText>
        </Button>
      </Link>
    </VStack>
  );
}
