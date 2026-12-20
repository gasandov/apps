import type { ChefMessage } from '@/lib/chef/types';

import type { Table } from 'tinybase/with-schemas';

import type { AppSchemas, AppStore } from './create-store';
import { defaultDeps, type Deps } from './recipes';

/** One message of the CHEF conversation as the screen shows it. */
export type ChatEntry = ChefMessage & Readonly<{ id: string; createdAt: number }>;

/** The conversation in the order it was written. */
export function chatFromTable(table: Table<AppSchemas[0], 'chefMessages'>): ChatEntry[] {
  return Object.entries(table)
    .map(([id, row]) => ({ id, role: row.role, content: row.content, createdAt: row.createdAt }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Adds a message to the end of the conversation. */
export function addChatMessage(
  store: AppStore,
  message: ChefMessage,
  deps: Deps = defaultDeps,
): string {
  const content = message.content.trim();
  if (content === '') {
    throw new Error('A chat message must not be empty');
  }
  const id = deps.newId();
  store.setRow('chefMessages', id, { role: message.role, content, createdAt: deps.now() });
  return id;
}

/** Deletes the whole conversation ("Nueva conversación"). */
export function clearChat(store: AppStore): void {
  store.delTable('chefMessages');
}
