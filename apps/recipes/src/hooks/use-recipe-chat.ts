import { useCallback, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { messagesForApi } from '@/lib/chef/chat-history';
import { ChefApiError } from '@/lib/chef/client';
import type { ChatRecipe, ChefErrorKind } from '@/lib/chef/types';
import { addRecipeMessage, recipeChatFromTable } from '@/store/recipe-chat';
import { useAppStore } from '@/store/store-provider';

export type RecipeChat = Readonly<{
  /** True while CHEF is answering. */
  pending: boolean;
  /** Why the last question got no answer; cleared by the next try. */
  error: ChefErrorKind | null;
  /** Consultas left today, as the API last reported it. */
  remaining: number | undefined;
  /** Adds the question to this recipe's conversation and asks CHEF. */
  send: (text: string) => void;
  /** Asks CHEF again after an error; the question is already in the conversation. */
  retry: () => void;
}>;

/** Questions about one saved recipe; the conversation is kept per recipe in the on-device store. */
export function useRecipeChat(recipeId: string, recipe: ChatRecipe): RecipeChat {
  const store = useAppStore();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ChefErrorKind | null>(null);
  const [remaining, setRemaining] = useState<number | undefined>(undefined);

  const ask = useCallback(() => {
    const history = recipeChatFromTable(store.getTable('recipeMessages'), recipeId);
    setPending(true);
    setError(null);
    chefClient
      .recipeChat(recipe, messagesForApi(history))
      .then(
        (answer) => {
          if (answer.reply.trim() === '') {
            setError('unavailable');
            return;
          }
          addRecipeMessage(store, recipeId, { role: 'assistant', content: answer.reply });
          setRemaining(answer.remaining);
        },
        (failure: unknown) => {
          setError(failure instanceof ChefApiError ? failure.kind : 'unavailable');
        },
      )
      .finally(() => setPending(false));
  }, [recipe, recipeId, store]);

  const send = useCallback(
    (text: string) => {
      if (pending || text.trim() === '') return;
      addRecipeMessage(store, recipeId, { role: 'user', content: text });
      ask();
    },
    [ask, pending, recipeId, store],
  );

  const retry = useCallback(() => {
    if (!pending) ask();
  }, [ask, pending]);

  return { pending, error, remaining, send, retry };
}
