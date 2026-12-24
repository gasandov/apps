import { Stack } from 'expo-router';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { es } from '@/i18n/es';

type MenuNoticeProps = Readonly<{
  /** The screen's title, in the header. */
  title: string;
  message: string;
}>;

/** A whole dish screen that can't do its job: why, and the way back to the menu. */
export function MenuNotice({ title, message }: MenuNoticeProps) {
  const goBack = useGoBack('/menu');
  return (
    <VStack
      space="md"
      className={`mx-auto w-full flex-1 bg-background pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
    >
      <Stack.Screen options={{ title }} />
      <Text>{message}</Text>
      <Button className="min-h-11 self-end" onPress={goBack}>
        <ButtonText>{es.dishForm.goToMenu}</ButtonText>
      </Button>
    </VStack>
  );
}
