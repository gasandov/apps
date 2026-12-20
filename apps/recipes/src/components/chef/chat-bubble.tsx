import { View } from 'react-native';

import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import type { ChefMessage } from '@/lib/chef/types';

/** One message of the conversation: the user's on the right, CHEF's on the left. */
export function ChatBubble({ role, content }: Readonly<ChefMessage>) {
  const mine = role === 'user';
  const strings = es.chef.chat;
  return (
    <View
      className={mine ? 'items-end' : 'items-start'}
      accessible
      accessibilityLabel={`${mine ? strings.you : strings.chef}: ${content}`}
    >
      <View
        className={
          mine
            ? 'max-w-[85%] rounded-2xl bg-primary px-4 py-3'
            : 'max-w-[85%] rounded-2xl border border-border bg-card px-4 py-3'
        }
      >
        <Text className={mine ? 'text-primary-foreground' : 'text-foreground'}>{content}</Text>
      </View>
    </View>
  );
}
