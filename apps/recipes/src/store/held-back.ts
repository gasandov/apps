import { instantOf } from './change-times';
import type { Cells } from './mergeable-stamps';
import { SAMPLE_ID_PREFIX } from './sample-recipes';

/**
 * What stays out of a space that doesn't have it (decision 0032). A space that fills up is left
 * for a new one, which every device joins with all its data. Without this, they would take there
 * what filled the old one: the marks of everything ever deleted, and the ticks of years of
 * grocery lists.
 *
 * It only leaves something for later and deletes nothing. If another device brings the row, the
 * space has it, and then what this device knows of it goes up as always. Whatever isn't surely
 * of before the space goes up too.
 */

/** The lists of the last weeks before the space go with their ticks. */
export const TICKS_KEPT_MS = 8 * 7 * 24 * 60 * 60_000;

/** A menu's id (see `menuIdForWeek`). */
const WEEK_MENU = /^week-(\d{4}-\d{2}-\d{2})$/;

/** Whether the row is a tick of the list that the menu makes, not something typed by hand, and when its week was. */
function weekOfTick(tableId: string, { menuId, extra }: Cells): number | undefined {
  const [, week] = WEEK_MENU.exec(String(menuId?.[0])) ?? [];
  return tableId === 'groceryItems' && extra?.[0] === false && week !== undefined
    ? Date.parse(week)
    : undefined;
}

/**
 * Whether a row that the space doesn't have stays out of it. `cells` is all of the row that
 * syncs, and `spaceCreatedAt` is by the server's clock (ms).
 *
 * Deleted samples always go: every new device has the samples, so it must find the deletion on
 * its first sync, the only time when it can tell which ones were in use there (decision 0024).
 */
export function staysOut(
  tableId: string,
  rowId: string,
  cells: Cells,
  spaceCreatedAt: number,
): boolean {
  const stamps = Object.values(cells);
  const created = instantOf(spaceCreatedAt);
  if (rowId.startsWith(SAMPLE_ID_PREFIX) || stamps.length === 0) {
    return false;
  }
  if (stamps.some(([, time]) => time === undefined || time >= created)) {
    return false; // Something happened to it since then.
  }
  const week = weekOfTick(tableId, cells);
  return (
    stamps.every(([value]) => value === undefined) ||
    (week !== undefined && week < spaceCreatedAt - TICKS_KEPT_MS)
  );
}
