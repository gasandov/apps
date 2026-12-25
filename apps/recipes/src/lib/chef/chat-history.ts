import type { ChefMessage } from './types';

/** The API's limits for one chat request (apps/recipes-api/src/chef/chat.ts). */
export const MAX_MESSAGES = 20;
export const MAX_MESSAGE_LENGTH = 2000;

/**
 * The part of a conversation to send to CHEF: the latest messages, each
 * short enough for the API. A long CHEF answer is cut so that it never makes
 * the next question fail.
 */
export function messagesForApi(history: readonly ChefMessage[]): ChefMessage[] {
  return history
    .slice(-MAX_MESSAGES)
    .map(({ role, content }) => ({ role, content: content.slice(0, MAX_MESSAGE_LENGTH) }));
}

/** True when the last message is a question CHEF has not answered. */
export function isUnanswered(history: readonly ChefMessage[]): boolean {
  return history.at(-1)?.role === 'user';
}
