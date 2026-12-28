import { useRouter } from 'expo-router';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

/** For an address that the app doesn't have, such as a link with a mistake. */
export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <VStack
      space="md"
      className={`mx-auto w-full flex-1 bg-background pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
    >
      <Text>{es.notFound.message}</Text>
      <Button className="min-h-11 self-end" onPress={() => router.replace('/')}>
        <ButtonText>{es.notFound.goToRecipes}</ButtonText>
      </Button>
    </VStack>
  );
}
