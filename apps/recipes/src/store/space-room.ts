import { MAX_ROOM, weighRecord } from '@apps/shared';

import { allCells, mapIds } from './mergeable-stamps';
import type { Relay } from './relay';

/**
 * The room to leave for the photos of other devices that ask at the same moment, some ten of them.
 * More would leave out photos of a space that is full of recipes.
 */
const MARGIN = 17_000;

/** How much a space weighs, as its room measures it. It goes through everything. */
export function weighSpace(relay: Relay): number {
  const [values] = relay.getMergeableValueDiff({});
  const rows = relay.getMergeableRowHashes(mapIds(relay.getMergeableTableHashes(), () => -1));
  const records = Object.entries(allCells(relay, rows)).flatMap(([tableId, tableRows]) =>
    Object.entries(tableRows ?? {}).map(
      ([rowId, cells]) => [JSON.stringify([tableId, rowId]), cells ?? {}] as const,
    ),
  );
  const all = Object.keys(values).length > 0 ? [...records, ['[]', values] as const] : records;
  return all.reduce(
    (sum, [key, things]) =>
      sum +
      weighRecord(
        key,
        mapIds(things, ([value, time = '']) => [time, value] as const),
      ),
    0,
  );
}

/**
 * Whether the row of one more photo fits in the space. Ask before uploading it, once the relay has
 * all that the server has: in a full space the photo stays on its device, and nothing else stops
 * syncing because of it.
 */
export const hasRoomForPhoto = (relay: Relay): boolean => weighSpace(relay) <= MAX_ROOM - MARGIN;
