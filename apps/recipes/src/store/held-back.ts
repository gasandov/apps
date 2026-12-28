import { instantOf } from './change-times';
import type { Cells } from './mergeable-stamps';

/**
 * What stays out of a space that doesn't have it (decision 0032). A space that fills up is left
 * for a new one, which every device joins with all its data. Without this, they would take there
 * most of what filled the old one: the rows of every deleted recipe, and the ticks of years of
 * grocery lists.
 *
 * Every deleted recipe does go, only without its lines, steps, dishes and favorite. So each
 * device learns that it is deleted, deletes those rows by itself, and never uses their ids
 * again. Any other deleted row goes too: nothing else would tell that an edit took away a line
 * of a recipe that is still there, and what someone writes later in that line would be lost.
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
 * A deleted row doesn't say whose it was, but one that went with its recipe has the time of
 * that deletion in every cell (see `recipeDeletionTimes`). Every change has a time of its own, so
 * a row deleted in any other way doesn't match, nor one with a cell newer than the deletion.
 */
export function staysOut(
  tableId: string,
  cells: Cells,
  spaceCreatedAt: number,
  getRecipeDeletionTimes: () => ReadonlySet<string>,
): boolean {
  const stamps = Object.values(cells);
  const created = instantOf(spaceCreatedAt);
  if (stamps.length === 0 || stamps.some(([, time]) => time === undefined || time >= created)) {
    return false; // Something happened to it since then.
  }
  if (stamps.every(([value]) => value === undefined)) {
    return (
      tableId !== 'recipes' &&
      stamps.every(([, time]) => time !== undefined && getRecipeDeletionTimes().has(time))
    );
  }
  const week = weekOfTick(tableId, cells);
  return week !== undefined && week < spaceCreatedAt - TICKS_KEPT_MS;
}
