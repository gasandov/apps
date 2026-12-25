import { timeJustAfter } from './change-times';
import type { AppStore } from './create-store';
import { recipeOfRow } from './deletion-rule';
import { mergeChanges } from './mergeable-content';
import { allCells, type Changes, mapIds } from './mergeable-stamps';
import { allowUploads, type Relay } from './relay';
import { finishRevived } from './revived-rows';
import { SAMPLE_ID_PREFIX } from './sample-recipes';
import { cellSyncs } from './synced-data';

/**
 * A sample recipe deleted on a device before it ever synced stays on the other
 * devices, and comes back on this one (decision 0024). Uploading that deletion
 * would delete the sample everywhere, even where it is in use.
 */

/** The samples in the relay that aren't on this device, by id. */
function samplesOnlyIn(relay: Relay, store: AppStore): ReadonlySet<string> {
  return new Set(
    relay.getRowIds('recipes').filter(
      (id) =>
        id.startsWith(SAMPLE_ID_PREFIX) &&
        // Without it, the recipe was deleted there too (see `deletion-rule.ts`).
        relay.hasCell('recipes', id, 'createdAt') &&
        !store.hasRow('recipes', id),
    ),
  );
}

/**
 * The relay's version of what was deleted here in those recipes. Its new time is
 * just after the deletion, not now: a change that another device made later, and
 * hasn't sent yet, still wins.
 */
function undoDeletions(store: AppStore, relay: Relay, recipeIds: ReadonlySet<string>): Changes {
  const rows = mapIds(relay.getTables(), (table, tableId) =>
    mapIds(table, (row, rowId) =>
      recipeIds.has(recipeOfRow(tableId, rowId, row.recipeId) ?? '') ? true : undefined,
    ),
  );
  const here = allCells(store, rows);
  return mapIds(allCells(relay, rows), (tableRows, tableId) =>
    mapIds(tableRows, (cells, rowId) => {
      const restored = mapIds(cells, ([value, time = ''], cellId) => {
        const [valueHere, timeHere = ''] = here[tableId]?.[rowId]?.[cellId] ?? [];
        const deletionWouldWin = valueHere === undefined && timeHere > time;
        return value !== undefined && deletionWouldWin && cellSyncs(tableId, cellId)
          ? ([value, timeJustAfter(timeHere)] satisfies [typeof value, string])
          : undefined;
      });
      return Object.keys(restored).length > 0 ? restored : undefined;
    }),
  );
}

/**
 * Ends the download of a relay made with `createFirstRelay`, and only then lets
 * anything be copied to it. `serverHashes` are the last content hashes that the
 * server sent. TinyBase doesn't fail if a download is cut short, but then they
 * aren't those of the relay: this returns false, changes nothing, and the relay
 * keeps refusing uploads. Wait for more or connect again.
 *
 * After true, samples deleted here that the others still have are back in the
 * saved store. Save it before noting that the first sync is done: if the app
 * closed in between, the next upload would delete them everywhere.
 */
export async function finishFirstDownload(
  store: AppStore,
  relay: Relay,
  serverHashes: readonly [tables: number, values: number],
): Promise<boolean> {
  const [tables, values] = relay.getMergeableContentHashes();
  if (tables !== serverHashes[0] || values !== serverHashes[1]) {
    return false;
  }
  const samples = samplesOnlyIn(relay, store);
  if (samples.size > 0) {
    const undone = undoDeletions(store, relay, samples);
    await mergeChanges(store, undone);
    await mergeChanges(store, finishRevived(store, undone));
  }
  allowUploads(relay);
  return true;
}
