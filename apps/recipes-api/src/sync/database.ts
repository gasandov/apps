// Minimal shapes of the D1 types we use (the project has no workers-types package).
export interface QueryResult {
  readonly results: readonly unknown[];
}

export interface Statement {
  bind(...values: (string | number)[]): Statement;
  all(): Promise<QueryResult>;
}

export interface Database {
  prepare(query: string): Statement;
  /** Runs the statements in order in one transaction: all of them apply, or none. */
  batch(statements: Statement[]): Promise<readonly QueryResult[]>;
}
