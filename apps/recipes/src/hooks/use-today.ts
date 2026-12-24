import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { msUntilTomorrow, toIsoDate } from '@/lib/week';

/**
 * Today, kept right while the screen stays open: it changes at midnight, when
 * the app comes back from the background and when the screen is visited again.
 * The same Date object is returned all day.
 */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date());

  const refresh = useCallback(() => {
    const now = new Date();
    setToday((shown) => (toIsoDate(shown) === toIsoDate(now) ? shown : now));
  }, []);

  useFocusEffect(refresh);

  useEffect(() => {
    // Timers stop while the app is in the background, so coming back checks too.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refresh();
      }
    });
    return () => subscription.remove();
  }, [refresh]);

  useEffect(() => {
    const timer = setTimeout(refresh, msUntilTomorrow(new Date()));
    return () => clearTimeout(timer);
  }, [refresh, today]);

  return today;
}
