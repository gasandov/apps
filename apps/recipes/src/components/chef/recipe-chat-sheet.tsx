import { useMemo, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, View } from 'react-native';

import { ChatBubble } from '@/components/chef/chat-bubble';
import { MessageBox } from '@/components/chef/message-box';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useRecipeChat } from '@/hooks/use-recipe-chat';
import { es } from '@/i18n/es';
import { toChatRecipe } from '@/lib/chef/recipe-chat';
import { useTable } from '@/store/hooks';
import { clearRecipeChat, recipeChatFromTable } from '@/store/recipe-chat';
import type { Recipe } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

type RecipeChatSheetProps = Readonly<{
  visible: boolean;
  recipe: Recipe;
  /** The servings the user is looking at; CHEF sees the scaled amounts. */
  servings: number;
  onClose: () => void;
}>;

/**
 * "Pregúntale a CHEF": questions about one saved recipe. The recipe goes with
 * every question, so CHEF answers from it and never swaps in another dish.
 */
export function RecipeChatSheet({ visible, recipe, servings, onClose }: RecipeChatSheetProps) {
  const strings = es.chef.recipeChat;
  const store = useAppStore();
  const chatRecipe = useMemo(() => toChatRecipe(recipe, servings), [recipe, servings]);
  const { pending, error, remaining, send, retry } = useRecipeChat(recipe.id, chatRecipe);
  const chat = recipeChatFromTable(useTable('recipeMessages'), recipe.id);
  const [confirmClear, setConfirmClear] = useState(false);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView
        className="flex-1 items-center justify-center bg-black/50 p-4"
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <VStack
          space="md"
          className="max-h-full w-full max-w-lg rounded-lg bg-background pt-5"
          role="dialog"
          aria-modal
          aria-label={strings.title(recipe.title)}
        >
          <HStack className="items-center justify-between gap-2 px-5">
            <Heading size="lg" className="flex-1">
              {strings.title(recipe.title)}
            </Heading>
            {chat.length > 0 && (
              <Button variant="outline" className="min-h-11" onPress={() => setConfirmClear(true)}>
                <ButtonText>{strings.newConversation}</ButtonText>
              </Button>
            )}
          </HStack>
          <ScrollView className="grow-0" contentContainerClassName="gap-3 px-5 pb-2">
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
                {es.chef.chat.thinking}
              </Text>
            )}
            {error !== null && (
              <VStack space="sm" role="alert">
                <Text className="text-destructive">{es.chef.errors[error]}</Text>
                {error !== 'daily_limit' && (
                  <View className="items-start">
                    <Button variant="outline" className="min-h-11" onPress={retry}>
                      <ButtonText>{es.chef.chat.retry}</ButtonText>
                    </Button>
                  </View>
                )}
              </VStack>
            )}
          </ScrollView>
          {remaining !== undefined && (
            <Text role="status" className="px-5 text-center text-sm text-muted-foreground">
              {es.chef.chat.remaining(remaining)}
            </Text>
          )}
          <MessageBox disabled={pending} onSend={send} className="px-3" />
          <View className="px-5 pb-4">
            <Button variant="outline" className="min-h-11" onPress={onClose}>
              <ButtonText>{strings.close}</ButtonText>
            </Button>
          </View>
        </VStack>
      </KeyboardAvoidingView>
      {/* Gone as soon as the sheet closes, not after its fade: that ends a check at once. */}
      {visible ? <TurnstileHost /> : null}
      <ConfirmDialog
        visible={confirmClear}
        title={strings.newConversation}
        message={es.chef.chat.newConversationConfirm}
        confirmLabel={es.chef.chat.newConversationYes}
        cancelLabel={es.chef.chat.newConversationNo}
        destructive
        onConfirm={() => {
          clearRecipeChat(store, recipe.id);
          setConfirmClear(false);
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </Modal>
  );
}
