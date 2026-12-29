import type { Database, Statement } from './database';

type Value = string | number;

/** A piece of SQL with its values, which may go inside another. */
export interface Sql {
  readonly text: string;
  readonly values: readonly Value[];
}

/** Values become `?`, so they are never read as SQL, and other pieces go in as they are. */
export function sql(texts: TemplateStringsArray, ...parts: readonly (Sql | Value)[]): Sql {
  const pieces = parts.map((part) =>
    typeof part === 'object' ? part : { text: '?', values: [part] },
  );
  return {
    text: texts.reduce((all, text, index) => `${all}${pieces[index - 1]?.text ?? ''}${text}`),
    values: pieces.flatMap(({ values }) => values),
  };
}

export const prepare = (db: Database, { text, values }: Sql): Statement =>
  db.prepare(text).bind(...values);
