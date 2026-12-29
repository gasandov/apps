import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { isUnanswered, messagesForApi } from '@/lib/chef/chat-history';
import { ChefApiError } from '@/lib/chef/client';
import type { ChatReply, ChefErrorKind, ChefMessage } from '@/lib/chef/types';

/** Where a conversation is kept and how CHEF is asked. */
export type Conversation = Readonly<{
  id: string;
  read: () => readonly ChefMessage[];
  add: (message: ChefMessage) => void;
  /** Deletes its messages. */
  clear: () => void;
  request: (messages: readonly ChefMessage[]) => Promise<ChatReply>;
}>;

type Status = Readonly<{
  /** True while CHEF is answering. */
  pending: boolean;
  /** Why the last question got no answer; cleared by the next try. */
  error: ChefErrorKind | null;
  /** Consultas left today, as the API last reported it. */
  remaining?: number;
}>;

export type ConversationState = Status &
  Readonly<{
    /** Adds the question to the conversation and asks CHEF. */
    send: (text: string) => void;
    /** Asks CHEF again; the question is already in the conversation. */
    retry: () => void;
    /** Deletes the conversation; an answer still on its way is ignored. */
    clear: () => void;
  }>;

const IDLE: Status = { pending: false, error: null, remaining: undefined };

/**
 * How each conversation stands. Kept outside the screens: an answer or an error still arrives after
 * the user leaves one, and on coming back the same question must not be sent twice.
 */
const statuses = new Map<string, Status>();
const listeners = new Set<() => void>();

/** The conversations that the user is looking at. */
const onScreen = new Set<string>();

function setStatus(id: string, status: Status | undefined): void {
  if (status) statuses.set(id, status);
  else statuses.delete(id);
  for (const listener of listeners) listener();
}

/** For a conversation that is deleted: drops its last error, and any answer still on its way. */
export function forgetConversation(id: string): void {
  setStatus(id, undefined);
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
  { id, read, add, clear: clearMessages, request }: Conversation,
  visible: boolean,
): ConversationState {
  const status = useSyncExternalStore(
    subscribe,
    () => statuses.get(id) ?? IDLE,
    () => IDLE,
  );

  useEffect(() => {
    if (!visible) return undefined;
    onScreen.add(id);
    return () => void onScreen.delete(id); // Leaving the screen closes it too.
  }, [id, visible]);

  const ask = useCallback(() => {
    const asking: Status = { ...(statuses.get(id) ?? IDLE), pending: true, error: null };
    setStatus(id, asking);
    /** False once the conversation was deleted, even if a new question is already on its way. */
    const isWanted = () => statuses.get(id) === asking;
    const finish = (result: Partial<Status>) =>
      setStatus(id, { ...asking, ...result, pending: false });

    request(messagesForApi(read())).then(
      ({ reply, remaining }) => {
        if (!isWanted()) return;
        if (reply.trim() === '') {
          finish({ error: 'unavailable' });
          return;
        }
        finish({ remaining });
        add({ role: 'assistant', content: reply });
      },
      (failure: unknown) => {
        if (!isWanted()) return;
        const kind = failure instanceof ChefApiError ? failure.kind : 'unavailable';
        finish({ error: kind === 'bot_check' && !onScreen.has(id) ? null : kind });
      },
    );
  }, [id, read, add, request]);

  // Both read the map and not `status`, which is one render late for a double tap.
  const send = useCallback(
    (text: string) => {
      if (statuses.get(id)?.pending || text.trim() === '') return;
      add({ role: 'user', content: text });
      ask();
    },
    [ask, add, id],
  );

  const retry = useCallback(() => {
    if (!statuses.get(id)?.pending && isUnanswered(read())) ask();
  }, [ask, id, read]);

  const clear = useCallback(() => {
    clearMessages();
    forgetConversation(id);
  }, [clearMessages, id]);

  return { ...status, send, retry, clear };
}
