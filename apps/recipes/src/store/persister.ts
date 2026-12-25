import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite/with-schemas';

import { createTinyBaseBackend } from './tinybase-backend';

const TABLE_NAME = 'recipes';

let db: SQLiteDatabase | undefined;

/** Opened on first use, not on import, so a failure is handled like any unreadable data. */
function openDb(): SQLiteDatabase {
  db ??= openDatabaseSync('recipes.db');
  return db;
}

/** Phones: saves the store in an on-device SQLite database. */
export const createStorageBackend = createTinyBaseBackend({
  hasSavedData: () =>
    openDb().getFirstSync(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      TABLE_NAME,
    ) !== null,
  createPersister: (store, onError) =>
    createExpoSqlitePersister(store, openDb(), TABLE_NAME, undefined, onError),
});
