import { timeJustAfter } from './change-times';
import { hasMarker } from './deletion-rule';
import { allCells, type ById, type Changes, mapIds, type StampedStore } from './mergeable-stamps';

/**
 * Finishes bringing back deleted rows. Only a sample recipe can come back (see
 * `first-sync.ts`), and what the server never knew of it stays deleted, such as
 * the link to its photo.
 *
 * TinyBase can't load such a mix: it takes a deleted cell that has a default for
 * the deletion of the whole row, and the cells it had already read show empty.
 * So this gives those cells the value they show, which is their default. Rows
 * that are deleted, also if only in part, are left alone.
 */
export function finishRevived(store: StampedStore, rows: ById<Record<string, unknown>>): Changes {
  return mapIds(allCells(store, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells, rowId) => {
      if (!hasMarker(store, tableId, rowId)) {
        return undefined;
      }
      const filled = mapIds(
        cells,
        ([value, time], cellId): Changes[string][string][string] | undefined => {
          const shown = store.getCell(tableId, rowId, cellId);
          return value === undefined && time && isCell(shown)
            ? [shown, timeJustAfter(time)]
            : undefined;
        },
      );
      return Object.keys(filled).length > 0 ? filled : undefined;
    }),
  );
}

function isCell(value: unknown): value is string | number | boolean | null {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}
