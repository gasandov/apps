import type { CellOrUndefined, ValueOrUndefined } from 'tinybase';

/** The stamped content of TinyBase's mergeable stores, and the parts of a store that read and change it. */

/** A thing with the time it was set. An undefined thing was deleted. */
export type Stamp<Thing> = [thing: Thing, time?: string];
/** By id, where TinyBase may have nothing for an id. */
export type ById<Thing> = Record<string, Thing | undefined>;
export type RowHashes = ById<Record<string, number>>;
export type CellHashes = ById<Record<string, ById<number>>>;

export type Cells = Record<string, Stamp<CellOrUndefined>>;
export type Values = Record<string, Stamp<ValueOrUndefined>>;
type TableStamp = Stamp<Record<string, Stamp<Cells>>>;
/** Cells by table and row. */
export type Changes = Record<string, Record<string, Cells>>;
export type StampedTables = Record<string, TableStamp>;

/**
 * The part of TinyBase's mergeable store that is needed here. The saved store
 * has a schema and the relay has none; both fit this.
 */
export interface StampedStore {
  getCell(tableId: string, rowId: string, cellId: string): unknown;
  getMergeableTableHashes(): ById<number>;
  getMergeableRowHashes(otherHashes: ById<number>): RowHashes;
  getMergeableCellHashes(otherHashes: RowHashes): CellHashes;
  getMergeableCellDiff(
    otherHashes: CellHashes,
  ): Stamp<ById<Stamp<Record<string, Stamp<ById<Stamp<CellOrUndefined>>>>>>>;
  getMergeableValueHashes(): ById<number>;
  getMergeableValueDiff(otherHashes: ById<number>): Stamp<ById<Stamp<ValueOrUndefined>>>;
  applyMergeableChanges(changes: [Stamp<StampedTables>, Stamp<Values>, 1]): unknown;
}

/** The same ids, each with what `change` returns for it. Ids it returns undefined for are left out. */
export function mapIds<From, To>(
  things: ById<From>,
  change: (thing: From, id: string) => To | undefined,
): Record<string, To> {
  const changed: [string, To][] = [];
  for (const [id, thing] of Object.entries(things)) {
    const result = thing === undefined ? undefined : change(thing, id);
    if (result !== undefined) {
      changed.push([id, result]);
    }
  }
  return Object.fromEntries(changed);
}

/** Every cell of these rows, deleted ones included. Rows the store doesn't have are left out. */
export function allCells(
  store: StampedStore,
  rows: ById<Record<string, unknown>>,
): ById<ById<ById<Stamp<CellOrUndefined>>>> {
  // Compared with rows that have no cells, TinyBase returns every cell in them.
  const [tables] = store.getMergeableCellDiff(mapIds(rows, (ids) => mapIds(ids, () => ({}))));
  return mapIds(tables, ([tableRows]) => mapIds(tableRows, ([cells]) => cells));
}

/** The changes in the form TinyBase merges, without the tables that have none. */
export function toStampedTables(changes: Changes): StampedTables {
  return mapIds(changes, (rows): TableStamp | undefined =>
    Object.keys(rows).length > 0 ? [mapIds(rows, (cells): Stamp<Cells> => [cells])] : undefined,
  );
}

export function hasChanges(changes: Changes, values: Values = {}): boolean {
  return [...Object.values(changes), values].some((things) => Object.keys(things).length > 0);
}

/** Applies nothing at all when there are no changes, so that no listener runs. */
export function applyStamped(store: StampedStore, changes: Changes, values: Values = {}): void {
  if (hasChanges(changes, values)) {
    store.applyMergeableChanges([[toStampedTables(changes)], [values], 1]);
  }
}
