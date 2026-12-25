import { useMemo } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import type { ChatRecipe } from '@/lib/chef/types';
import { addRecipeMessage, clearRecipeChat, recipeChatFromTable } from '@/store/recipe-chat';
import { useAppStore } from '@/store/store-provider';

import {
  forgetConversation,
  useConversation,
  type Conversation,
  type ConversationState,
} from './use-conversation';

const conversationId = (recipeId: string) => `recipe:${recipeId}`;

/** Call it when a recipe is deleted, which also deletes its conversation. */
export function forgetRecipeChat(recipeId: string): void {
  forgetConversation(conversationId(recipeId));
}

/** Questions about one saved recipe; the conversation is kept per recipe in the on-device store. */
export function useRecipeChat(
  recipeId: string,
  recipe: ChatRecipe,
  visible: boolean,
): ConversationState {
  const store = useAppStore();
  const conversation = useMemo<Conversation>(
    () => ({
      id: conversationId(recipeId),
      read: () => recipeChatFromTable(store.getTable('recipeMessages'), recipeId),
      add: (message) => addRecipeMessage(store, recipeId, message),
      clear: () => clearRecipeChat(store, recipeId),
      request: (messages) => chefClient.recipeChat(recipe, messages),
    }),
    [store, recipeId, recipe],
  );
  return useConversation(conversation, visible);
}
