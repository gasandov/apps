import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { isUnanswered, messagesForApi } from '@/lib/chef/chat-history';
import { ChefApiError } from '@/lib/chef/client';
import type { ChatReply, ChefErrorKind, ChefMessage } from '@/lib/chef/types';

/** Where a conversation is kept and how CHEF is asked. */
export type Conversation = Readonly<{
  id: string;
  read: () => readonly ChefMessage[];
  add: (message: ChefMessage) => void;
  request: (messages: readonly ChefMessage[]) => Promise<ChatReply>;
}>;

export type ConversationState = Readonly<{
  /** True while CHEF is answering. */
  pending: boolean;
  /** Why the last question got no answer; cleared by the next try. */
  error: ChefErrorKind | null;
  /** Consultas left today, as the API last reported it. */
  remaining: number | undefined;
  /** Adds the question to the conversation and asks CHEF. */
  send: (text: string) => void;
  /** Asks CHEF again; the question is already in the conversation. */
  retry: () => void;
}>;

/**
 * Conversations CHEF is answering now. Kept outside the screens: an answer still arrives after the
 * user leaves one, and on coming back the same question must not be sent twice.
 */
const answering = new Set<string>();
const listeners = new Set<() => void>();

function setAnswering(id: string, active: boolean): void {
  if (active) answering.add(id);
  else answering.delete(id);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Questions and answers of one conversation. `visible` says whether the user is looking: closing
 * cancels a running bot check, and that error must not be waiting for them when they come back.
 */
export function useConversation(
  { id, read, add, request }: Conversation,
  visible: boolean,
): ConversationState {
  const pending = useSyncExternalStore(
    subscribe,
    () => answering.has(id),
    () => false,
  );
  const [error, setError] = useState<ChefErrorKind | null>(null);
  const [remaining, setRemaining] = useState<number | undefined>(undefined);
  const looking = useRef(visible);

  useEffect(() => {
    looking.current = visible;
  }, [visible]);

  const ask = useCallback(() => {
    setAnswering(id, true);
    setError(null);
    request(messagesForApi(read()))
      .then(
        (answer) => {
          if (answer.reply.trim() === '') {
            setError('unavailable');
            return;
          }
          add({ role: 'assistant', content: answer.reply });
          setRemaining(answer.remaining);
        },
        (failure: unknown) => {
          const kind = failure instanceof ChefApiError ? failure.kind : 'unavailable';
          if (kind !== 'bot_check' || looking.current) setError(kind);
        },
      )
      .finally(() => setAnswering(id, false));
  }, [id, read, add, request]);

  // Both read `answering` and not `pending`, which is one render late for a double tap.
  const send = useCallback(
    (text: string) => {
      if (answering.has(id) || text.trim() === '') return;
      add({ role: 'user', content: text });
      ask();
    },
    [ask, add, id],
  );

  const retry = useCallback(() => {
    if (!answering.has(id) && isUnanswered(read())) ask();
  }, [ask, id, read]);

  return { pending, error, remaining, send, retry };
}
