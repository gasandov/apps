import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite/with-schemas';

import type { AppStore } from './create-store';

const TABLE_NAME = 'recipes';

let db: SQLiteDatabase | undefined;

/** Opened on first use, not on import, so a failure is handled like any unreadable data. */
function openDb(): SQLiteDatabase {
  db ??= openDatabaseSync('recipes.db');
  return db;
}

/** Phones: saves the store in an on-device SQLite database. */
export function createAppPersister(store: AppStore, onError: (error: unknown) => void) {
  return createExpoSqlitePersister(store, openDb(), TABLE_NAME, undefined, onError);
}

/** Whether anything was saved before, so a failed load is not mistaken for a first launch. */
export function hasSavedData(): boolean {
  const table = openDb().getFirstSync(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    TABLE_NAME,
  );
  return table !== null;
}
