import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Database, QueryResult, Statement } from './database';

interface TestStatement extends Statement {
  run(): QueryResult;
}

/** Test only: the D1 calls we use, on in-memory SQLite with the real migrations applied. */
export function createTestDatabase() {
  const sqlite = new DatabaseSync(':memory:');
  const migrations = new URL('../../migrations/', import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  const runners = new WeakMap<Statement, TestStatement>();

  function statement(query: string, values: readonly (string | number)[]): TestStatement {
    const run = () => ({ results: sqlite.prepare(query).all(...values) });
    const made: TestStatement = {
      bind: (...bound) => statement(query, bound),
      all: async () => run(),
      run,
    };
    runners.set(made, made);
    return made;
  }

  const db: Database = {
    prepare: (query) => statement(query, []),
    batch: async (statements) => {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((item) => {
          const runner = runners.get(item);
          if (!runner) throw new Error('Statement from another database');
          return runner.run();
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, rows: (query: string) => sqlite.prepare(query).all() };
}
