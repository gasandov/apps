import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { toIsoDate, weekStartOf } from '@/lib/week';

/**
 * Today and the week a tab shows, starting on this week. The tab stays open in
 * the background, so the date is checked again on each visit: after midnight
 * "Hoy" moves, and a week left on "this week" follows the calendar.
 * Each tab keeps its own week: changing it on Menú doesn't move Lista de compras.
 */
export function useShownWeek() {
  const [today, setToday] = useState(() => new Date());
  const [weekStart, setWeekStart] = useState(() => weekStartOf(today));

  useFocusEffect(
    useCallback(() => {
      const now = new Date();
      if (toIsoDate(now) === toIsoDate(today)) {
        return;
      }
      setToday(now);
      setWeekStart((shown) => (shown === weekStartOf(today) ? weekStartOf(now) : shown));
    }, [today]),
  );

  return { today, weekStart, setWeekStart };
}
