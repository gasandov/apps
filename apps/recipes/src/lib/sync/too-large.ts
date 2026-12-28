import { MAX_RECORD, weighRecord } from '@apps/shared';

import type { AppStore } from '@/store/create-store';
import { allCells, type ById, type Cells, mapIds } from '@/store/mergeable-stamps';
import { isRecentlyDeleted } from '@/store/recently-deleted';
import { cellSyncs, tableSyncs, valueSyncs } from '@/store/synced-data';

/** What the space refuses for its long text: a recipe, or something else that syncs. */
export type TooLarge =
  | Readonly<{
      kind: 'recipe';
      id: string;
      title: string;
      /** It is in «Eliminadas recientemente», which also syncs. */
      isDeleted?: boolean;
    }>
  | Readonly<{ kind: 'other' }>;

/**
 * A record with less text than this always fits: in JSON a character takes 6 bytes at most, which
 * weigh 24, and there is plenty left for its ids and times. So almost no record has to be weighed.
 */
const ALWAYS_FITS = 15_000;

function hasLongText(cells: Readonly<Record<string, unknown>>): boolean {
  const length = Object.values(cells).reduce<number>(
    (sum, value) => sum + (typeof value === 'string' ? value.length : 0),
    0,
  );
  return length > ALWAYS_FITS;
}

/** As the room does (see `weighRecord`), with what the relay sends to it. */
function weigh(
  address: readonly string[],
  cells: ById<Cells[string]>,
  syncs: (id: string) => boolean,
) {
  return weighRecord(
    JSON.stringify(address),
    mapIds(cells, ([value, time = ''], id) => (syncs(id) ? ([time, value] as const) : undefined)),
  );
}

/**
 * The heaviest record over the room's limit, by the recipe that has it if there is one. Undefined
 * if all of them fit, so what is full is the space. Call it only after the room refused something:
 * it goes through everything.
 */
export function findTooLarge(store: AppStore): TooLarge | undefined {
  let heaviest: Readonly<{ weight: number; id: string }> | undefined;
  let hasOther = false;
  for (const [tableId, rows] of Object.entries(store.getTables())) {
    const longRows = Object.keys(rows).filter((rowId) => hasLongText(rows[rowId] ?? {}));
    if (!tableSyncs(tableId) || longRows.length === 0) {
      continue;
    }
    const asked = Object.fromEntries(longRows.map((rowId) => [rowId, true]));
    const cellsOf = allCells(store, { [tableId]: asked })[tableId] ?? {};
    for (const rowId of longRows) {
      const weight = weigh([tableId, rowId], cellsOf[rowId] ?? {}, (id) => cellSyncs(tableId, id));
      if (weight <= MAX_RECORD) {
        continue;
      }
      const recipeId =
        tableId === 'recipes'
          ? rowId
          : tableId === 'recipeIngredients' || tableId === 'recipeSteps'
            ? store.getCell(tableId, rowId, 'recipeId')
            : undefined;
      if (recipeId === undefined || !store.hasRow('recipes', recipeId)) {
        hasOther = true;
      } else if (weight > (heaviest?.weight ?? 0)) {
        heaviest = { weight, id: recipeId };
      }
    }
  }
  if (heaviest !== undefined) {
    const { id } = heaviest;
    const title = store.getCell('recipes', id, 'title') ?? '';
    return { kind: 'recipe', id, title, ...(isRecentlyDeleted(store, id) && { isDeleted: true }) };
  }
  const [values] = store.getMergeableValueDiff({});
  return hasOther || weigh([], values, valueSyncs) > MAX_RECORD ? { kind: 'other' } : undefined;
}
