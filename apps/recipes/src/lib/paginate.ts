export type Page<T> = Readonly<{
  items: readonly T[];
  /** The page shown, from 1; always one that exists. */
  page: number;
  /** At least 1, also for an empty list. */
  pageCount: number;
}>;

/** One page of a list. A page out of range becomes the nearest one that exists. */
export function paginate<T>(items: readonly T[], page: number, pageSize: number): Page<T> {
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(pageCount, Math.max(1, page));
  const start = (current - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), page: current, pageCount };
}
