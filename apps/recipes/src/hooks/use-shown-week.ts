import { useState } from 'react';

import { useToday } from '@/hooks/use-today';
import { weekAfterDayChange, weekStartOf } from '@/lib/week';

/**
 * Today and the week a tab shows, starting on this week. The tab stays open in
 * the background, so when the day changes "Hoy" moves, and a week left on
 * "this week" follows the calendar.
 * With `keepPast: false`, any shown week that has passed moves to this week.
 * Each tab keeps its own week: changing it on Menú doesn't move Lista de compras.
 */
export function useShownWeek({ keepPast = true }: Readonly<{ keepPast?: boolean }> = {}) {
  const today = useToday();
  const [shown, setShown] = useState(() => ({ weekStart: weekStartOf(today), asOf: today }));

  // Worked out while rendering, so no frame pairs the new day with the old week.
  const current =
    shown.asOf === today
      ? shown
      : {
          weekStart: weekAfterDayChange(shown.weekStart, shown.asOf, today, keepPast),
          asOf: today,
        };
  if (current !== shown) {
    setShown(current);
  }

  return {
    today,
    weekStart: current.weekStart,
    setWeekStart: (weekStart: string) => setShown({ weekStart, asOf: today }),
  };
}
