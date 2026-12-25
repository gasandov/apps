import { View } from 'react-native';

import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { isUnanswered } from '@/lib/chef/chat-history';
import type { ChefErrorKind, ChefMessage } from '@/lib/chef/types';

type UnansweredNoticeProps = Readonly<{
  chat: readonly ChefMessage[];
  pending: boolean;
  error: ChefErrorKind | null;
  onRetry: () => void;
}>;

/**
 * Why the last question got no answer, and the button to ask again. With no error to explain, it
 * only says so: the user closed the chat or the app in the middle of the question.
 */
export function UnansweredNotice({ chat, pending, error, onRetry }: UnansweredNoticeProps) {
  // A daily limit will not pass by trying again, so only other errors offer it.
  const canRetry = !pending && error !== 'daily_limit' && isUnanswered(chat);
  if (error === null && !canRetry) return null;
  return (
    <VStack space="sm" role={error === null ? undefined : 'alert'}>
      {error === null ? (
        <Text className="text-muted-foreground">{es.chef.chat.unanswered}</Text>
      ) : (
        <Text className="text-destructive">{es.chef.errors[error]}</Text>
      )}
      {canRetry ? (
        <View className="items-start">
          <Button variant="outline" className="min-h-11" onPress={onRetry}>
            <ButtonText>{es.chef.chat.retry}</ButtonText>
          </Button>
        </View>
      ) : null}
    </VStack>
  );
}
