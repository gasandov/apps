import { SYNC_PING } from '@apps/shared';
import type { Cell } from 'tinybase';

import { timeJustAfter } from './change-times';
import { type AppStore, createAppStore } from './create-store';
import { checkDeletions, hasMarker, recipeOfRow } from './deletion-rule';
import { mergeChanges } from './mergeable-content';
import {
  allCells,
  applyStamped,
  type ById,
  type Cells,
  type Changes,
  mapIds,
} from './mergeable-stamps';
import { allowUploads, type Relay } from './relay';
import { isRecentlyDeleted } from './recently-deleted';
import { SAMPLE_ID_PREFIX } from './sample-recipes';
import { cellSyncs } from './synced-data';

/**
 * A sample recipe deleted on a device before it ever synced stays on the other
 * devices, and comes back on this one (decision 0024). Uploading that deletion
 * would delete the sample everywhere, even where it is in use.
 */

/** The hashes of everything a store holds, as `getMergeableContentHashes` returns them. */
export type ContentHashes = readonly [tables: number, values: number];

/**
 * The server's content hashes, if this message has them. The arguments are those
 * of TinyBase's `onReceive`, after the sender. The room's answer to a ping looks
 * like the hashes of an empty space but says nothing, so it is ignored.
 *
 * The server only sends its hashes when asked: call the synchronizer's `load()`.
 */
export function readServerHashes(
  requestId: string | null | undefined,
  message: number,
  body: unknown,
): ContentHashes | undefined {
  // TinyBase's `Message.Response` and `Message.ContentHashes`, const enums that can't be read at run time.
  if (requestId === SYNC_PING.id || (message !== 0 && message !== 2) || !Array.isArray(body)) {
    return undefined;
  }
  const [tables, values, ...rest]: unknown[] = body;
  return typeof tables === 'number' && typeof values === 'number' && rest.length === 0
    ? [tables, values]
    : undefined;
}

/**
 * The samples that are in the relay and were deleted on this device, by id: for good, or
 * recently (`recently-deleted.ts`) if the others still show them.
 */
function samplesDeletedHere(store: AppStore, relay: Relay): ReadonlySet<string> {
  // The rule, not what shows: an edit from the relay may already be on top of the deletion.
  const { deletedRecipes } = checkDeletions(store).checked;
  const recentlyDeleted = store
    .getRowIds('recipes')
    .filter((id) => isRecentlyDeleted(store, id) && !relay.getCell('recipes', id, 'deletedAt'));
  return new Set(
    [...deletedRecipes.keys(), ...recentlyDeleted].filter(
      (id) => id.startsWith(SAMPLE_ID_PREFIX) && hasMarker(relay, 'recipes', id),
    ),
  );
}

/**
 * The relay's version of those recipes, for every cell that is deleted here, and for the
 * date of those recently deleted. Each
 * cell gets a new time just after its own deletion: not now, nor the last one in
 * the row, so that a change that another device made later, and hasn't sent yet,
 * still wins.
 *
 * No cell stays deleted, or the rule would take the row for deleted, and TinyBase
 * could not load it. What the relay doesn't have, such as the photo, gets its
 * default value.
 */
async function undoDeletions(
  store: AppStore,
  relay: Relay,
  recipeIds: ReadonlySet<string>,
): Promise<Changes> {
  const rows = mapIds(relay.getTables(), (table, tableId) =>
    mapIds(table, (row, rowId) =>
      recipeIds.has(recipeOfRow(tableId, rowId, row.recipeId) ?? '') ? true : undefined,
    ),
  );
  const theirs = mapIds(allCells(relay, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells) =>
      mapIds(cells, (stamp, cellId) => (cellSyncs(tableId, cellId) ? stamp : undefined)),
    ),
  );
  // The app's store fills in the default of each cell that a row doesn't have.
  const filled = createAppStore();
  await mergeChanges(filled, theirs);
  const defaults: ById<ById<ById<Cell>>> = filled.getTables();

  return mapIds(allCells(store, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells, rowId) => {
      const deleted = mapIds(cells, ([value, time], cellId) => {
        const isDate = tableId === 'recipes' && cellId === 'deletedAt' && Boolean(value);
        return (value === undefined || isDate) && time ? time : undefined;
      });
      return mapIds(deleted, (deletedAt, cellId): Cells[string] | undefined => {
        const [value, time = ''] = theirs[tableId]?.[rowId]?.[cellId] ?? [];
        if (value !== undefined) {
          return [value, time > deletedAt ? time : timeJustAfter(deletedAt)];
        }
        const byDefault = defaults[tableId]?.[rowId]?.[cellId];
        return byDefault === undefined ? undefined : [byDefault, timeJustAfter(deletedAt)];
      });
    }),
  );
}

/**
 * Brings back the samples deleted here that the others still have, once the relay
 * has all that the space has. `serverHashes` are the last content hashes that the
 * server sent (see `readServerHashes`). TinyBase doesn't fail if a download is
 * cut short, but then they aren't those of the relay: this returns false and
 * changes nothing. The same happens if another device changed something meanwhile.
 * Call the synchronizer's `load()`, which brings the rest and asks for the hashes
 * again, and try once more.
 *
 * The relay keeps refusing uploads until `endFirstSync`.
 */
export async function restoreSamples(
  store: AppStore,
  relay: Relay,
  serverHashes: ContentHashes,
): Promise<boolean> {
  const [tables, values] = relay.getMergeableContentHashes();
  if (tables !== serverHashes[0] || values !== serverHashes[1]) {
    return false;
  }
  // What is left of the relay's deleted rows must not come back.
  applyStamped(relay, checkDeletions(relay).changes);
  const samples = samplesDeletedHere(store, relay);
  if (samples.size > 0) {
    await mergeChanges(store, await undoDeletions(store, relay, samples));
  }
  return true;
}

/**
 * Lets things be copied to the relay, once `restoreSamples` returned true and the
 * store is saved: if the app closed before that, the next upload would delete the
 * samples everywhere. Returns false, and allows nothing, if one more sample that
 * was deleted here arrived meanwhile: then restore and save again.
 *
 * It looks and allows at once. Copy to the relay right after it, without waiting
 * for anything, or one more could arrive. `onDone` runs just before uploads are
 * allowed; if it throws, they aren't.
 */
export function endFirstSync(store: AppStore, relay: Relay, onDone?: () => void): boolean {
  if (samplesDeletedHere(store, relay).size > 0) {
    return false;
  }
  onDone?.();
  allowUploads(relay);
  return true;
}
