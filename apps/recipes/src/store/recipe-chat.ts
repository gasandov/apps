import type { ChefMessage } from '@/lib/chef/types';

import type { Table } from 'tinybase/with-schemas';

import type { AppSchemas, AppStore } from './create-store';
import { defaultDeps, type Deps } from './recipes';

/** One message of a recipe conversation as the sheet shows it. */
export type RecipeChatEntry = ChefMessage & Readonly<{ id: string; createdAt: number }>;

/** The conversation about one recipe, in the order it was written. */
export function recipeChatFromTable(
  table: Table<AppSchemas[0], 'recipeMessages'>,
  recipeId: string,
): RecipeChatEntry[] {
  return Object.entries(table)
    .filter(([, row]) => row.recipeId === recipeId)
    .map(([id, row]) => ({ id, role: row.role, content: row.content, createdAt: row.createdAt }))
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Adds a message to the end of one recipe's conversation. */
export function addRecipeMessage(
  store: AppStore,
  recipeId: string,
  message: ChefMessage,
  deps: Deps = defaultDeps,
): string {
  const content = message.content.trim();
  if (content === '') {
    throw new Error('A chat message must not be empty');
  }
  const id = deps.newId();
  store.setRow('recipeMessages', id, {
    recipeId,
    role: message.role,
    content,
    createdAt: deps.now(),
  });
  return id;
}

/** Deletes one recipe's conversation ("Nueva conversación"). */
export function clearRecipeChat(store: AppStore, recipeId: string): void {
  store.transaction(() => {
    for (const rowId of store.getRowIds('recipeMessages')) {
      if (store.getCell('recipeMessages', rowId, 'recipeId') === recipeId) {
        store.delRow('recipeMessages', rowId);
      }
    }
  });
}
