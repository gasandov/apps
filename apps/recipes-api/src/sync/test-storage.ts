import { DatabaseSync } from 'node:sqlite';
import type { RoomStorage } from 'cloudflare:workers';

/** Test only: a Durable Object's storage on in-memory SQLite. Counts the rows written and read. */
export function createTestStorage() {
  const sqlite = new DatabaseSync(':memory:');
  const state = { written: 0, read: 0, failAfterWrites: Infinity };
  const storage: Pick<RoomStorage, 'sql' | 'transactionSync'> = {
    sql: {
      exec: (query, ...values) => {
        if (query.startsWith('INSERT')) {
          if (state.written >= state.failAfterWrites) throw new Error('Out of space');
          state.written++;
        }
        const rows = sqlite.prepare(query).all(...values);
        state.read += rows.length;
        return { toArray: () => rows, [Symbol.iterator]: () => rows[Symbol.iterator]() };
      },
    },
    transactionSync: (action) => {
      sqlite.exec('BEGIN');
      try {
        const result = action();
        sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { storage, state, run: (query: string) => sqlite.prepare(query).all() };
}

export type TestStorage = ReturnType<typeof createTestStorage>;
