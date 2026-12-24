import { useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  View,
} from 'react-native';

import { ChatBubble } from '@/components/chef/chat-bubble';
import { MessageBox } from '@/components/chef/message-box';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { SafeAreaView } from '@/components/safe-area-view';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useChefChat } from '@/hooks/use-chef-chat';
import { es } from '@/i18n/es';
import { chatFromTable, clearChat } from '@/store/chef-chat';
import { useTable } from '@/store/hooks';
import { useAppStore } from '@/store/store-provider';

/**
 * CHEF chat: ask cooking questions. The conversation is kept on the device
 * (and cleared with "Nueva conversación"); each question counts against the
 * daily limit, so the screen says how many are left.
 */
export default function ChefScreen() {
  const strings = es.chef.chat;
  const store = useAppStore();
  const chat = chatFromTable(useTable('chefMessages'));
  const { pending, error, remaining, send, retry } = useChefChat();
  const [confirmClear, setConfirmClear] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);

  // Keep the newest message in view as the conversation grows.
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: true });
  }, [chat.length, pending, error]);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <HStack
          className={`w-full items-center justify-between self-center pb-2 pt-6 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
        >
          <Heading size="2xl">{strings.title}</Heading>
          {chat.length > 0 && (
            <Button variant="outline" className="min-h-11" onPress={() => setConfirmClear(true)}>
              <ButtonText>{strings.newConversation}</ButtonText>
            </Button>
          )}
        </HStack>
        <ScrollView
          ref={scroll}
          contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-3 py-6`}
        >
          {chat.length === 0 ? (
            <VStack space="md">
              <Text className="text-muted-foreground">{strings.intro}</Text>
              {strings.starters.map((starter) => (
                <Button
                  key={starter}
                  variant="outline"
                  className="min-h-11 justify-start"
                  isDisabled={pending}
                  onPress={() => send(starter)}
                >
                  <ButtonText>{starter}</ButtonText>
                </Button>
              ))}
            </VStack>
          ) : (
            chat.map(({ id, role, content }) => (
              <ChatBubble key={id} role={role} content={content} />
            ))
          )}
          {pending && (
            <Text role="status" className="text-muted-foreground">
              {strings.thinking}
            </Text>
          )}
          {error !== null && (
            <VStack space="sm" role="alert">
              <Text className="text-destructive">{es.chef.errors[error]}</Text>
              {/* A daily limit will not pass by trying again, so only other errors offer it. */}
              {error !== 'daily_limit' && (
                <View className="items-start">
                  <Button variant="outline" className="min-h-11" onPress={retry}>
                    <ButtonText>{strings.retry}</ButtonText>
                  </Button>
                </View>
              )}
            </VStack>
          )}
        </ScrollView>
        {remaining !== undefined && (
          <Text
            role="status"
            className={`pb-2 text-center text-sm text-muted-foreground ${PAGE_PADDING_CLASS}`}
          >
            {strings.remaining(remaining)}
          </Text>
        )}
        <MessageBox disabled={pending} onSend={send} className={PAGE_PADDING_CLASS} />
      </KeyboardAvoidingView>
      <ConfirmDialog
        visible={confirmClear}
        title={strings.newConversation}
        message={strings.newConversationConfirm}
        confirmLabel={strings.newConversationYes}
        cancelLabel={strings.newConversationNo}
        destructive
        onConfirm={() => {
          clearChat(store);
          setConfirmClear(false);
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </SafeAreaView>
  );
}
