import { useMemo } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { addChatMessage, chatFromTable, clearChat } from '@/store/chef-chat';
import { useAppStore } from '@/store/store-provider';

import { useConversation, type Conversation, type ConversationState } from './use-conversation';

/** The CHEF conversation: questions and answers are kept in the on-device store. */
export function useChefChat(): ConversationState {
  const store = useAppStore();
  const conversation = useMemo<Conversation>(
    () => ({
      id: 'chef',
      read: () => chatFromTable(store.getTable('chefMessages')),
      add: (message) => addChatMessage(store, message),
      clear: () => clearChat(store),
      request: chefClient.chat,
    }),
    [store],
  );
  return useConversation(conversation, true);
}
