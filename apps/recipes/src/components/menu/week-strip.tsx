import { View } from 'react-native';

import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import { DAYS_IN_WEEK, dateOfDay, dayLabel } from '@/lib/week';

type WeekStripProps = Readonly<{
  weekStart: string;
  /** Index of today (0 is Monday) when the shown week is this week. */
  todayIndex: number | null;
  /** Days that have at least one dish or an eating-out meal. */
  plannedDays: ReadonlySet<number>;
  onSelectDay: (day: number) => void;
}>;

const DAYS = Array.from({ length: DAYS_IN_WEEK }, (_, day) => day);

/** Seven day buttons in a row: today is filled, planned days have a dot; a tap jumps to that day's card. */
export function WeekStrip({ weekStart, todayIndex, plannedDays, onSelectDay }: WeekStripProps) {
  return (
    <View className="flex-row justify-between" role="group" aria-label={es.menu.weekDays}>
      {DAYS.map((day) => {
        const isToday = day === todayIndex;
        return (
          <Pressable
            key={day}
            accessibilityRole="button"
            accessibilityLabel={es.menu.goToDay(
              dayLabel(weekStart, day),
              isToday,
              plannedDays.has(day),
            )}
            accessibilityState={{ selected: isToday }}
            onPress={() => onSelectDay(day)}
            className="min-h-16 min-w-11 flex-1 items-center gap-1 rounded-lg py-1 active:bg-muted/50 web:hover:bg-muted/50 web:focus-visible:ring-2 web:focus-visible:ring-primary"
          >
            <Text size="sm" className="text-muted-foreground">
              {(es.week.days[day] ?? '').charAt(0).toUpperCase()}
            </Text>
            <View
              className={`size-9 items-center justify-center rounded-full ${isToday ? 'bg-primary' : ''}`}
            >
              <Text
                bold={isToday}
                className={isToday ? 'text-primary-foreground' : 'text-foreground'}
              >
                {dateOfDay(weekStart, day).getDate()}
              </Text>
            </View>
            <View
              className={`size-1.5 rounded-full ${plannedDays.has(day) ? 'bg-highlight' : ''}`}
            />
          </Pressable>
        );
      })}
    </View>
  );
}
