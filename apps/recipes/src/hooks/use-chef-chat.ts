import { useCallback, useState } from 'react';

import { chefClient } from '@/lib/chef/chef-client';
import { messagesForApi } from '@/lib/chef/chat-history';
import { ChefApiError } from '@/lib/chef/client';
import type { ChefErrorKind } from '@/lib/chef/types';
import { addChatMessage, chatFromTable } from '@/store/chef-chat';
import { useAppStore } from '@/store/store-provider';

export type ChefChat = Readonly<{
  /** True while CHEF is answering. */
  pending: boolean;
  /** Why the last question got no answer; cleared by the next try. */
  error: ChefErrorKind | null;
  /** Consultas left today, as the API last reported it. */
  remaining: number | undefined;
  /** Adds the question to the conversation and asks CHEF. */
  send: (text: string) => void;
  /** Asks CHEF again after an error; the question is already in the conversation. */
  retry: () => void;
}>;

/** The CHEF conversation: questions and answers are kept in the on-device store. */
export function useChefChat(): ChefChat {
  const store = useAppStore();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ChefErrorKind | null>(null);
  const [remaining, setRemaining] = useState<number | undefined>(undefined);

  const ask = useCallback(() => {
    const history = chatFromTable(store.getTable('chefMessages'));
    setPending(true);
    setError(null);
    chefClient
      .chat(messagesForApi(history))
      .then(
        (answer) => {
          if (answer.reply.trim() === '') {
            setError('unavailable');
            return;
          }
          addChatMessage(store, { role: 'assistant', content: answer.reply });
          setRemaining(answer.remaining);
        },
        (failure: unknown) => {
          setError(failure instanceof ChefApiError ? failure.kind : 'unavailable');
        },
      )
      .finally(() => setPending(false));
  }, [store]);

  const send = useCallback(
    (text: string) => {
      if (pending || text.trim() === '') return;
      addChatMessage(store, { role: 'user', content: text });
      ask();
    },
    [ask, pending, store],
  );

  const retry = useCallback(() => {
    if (!pending) ask();
  }, [ask, pending]);

  return { pending, error, remaining, send, retry };
}
