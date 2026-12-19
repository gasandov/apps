import { type ComponentRef, useMemo, useRef } from 'react';
import { ScrollView, useWindowDimensions, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { DayCard } from '@/components/menu/day-card';
import { WeekSwitcher } from '@/components/menu/week-switcher';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useShownWeek } from '@/hooks/use-shown-week';
import { es } from '@/i18n/es';
import { planWeek, weekColumns } from '@/lib/menu';
import { GRID_MAX_WIDTH } from '@/lib/recipe-grid';
import { dayIndexOf } from '@/lib/week';
import { useTable, useValue } from '@/store/hooks';
import { setMealOut, weekDishesFromTables, weekMealsOutFromTables } from '@/store/menus';
import { useAppStore } from '@/store/store-provider';

const CONTENT_STYLE = { maxWidth: GRID_MAX_WIDTH };

export default function MenuScreen() {
  const { today, weekStart, setWeekStart } = useShownWeek();
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  // True until today's card has been scrolled to, once, when the screen first opens.
  const scrollToToday = useRef(true);
  // Where the day cards start in the scrolled content, and where today's card
  // sits among them; layout events can arrive in either order.
  const daysTop = useRef<number>(undefined);
  const todayTop = useRef<number>(undefined);

  function scrollToTodayWhenReady() {
    if (!scrollToToday.current || daysTop.current === undefined || todayTop.current === undefined) {
      return;
    }
    scrollToToday.current = false;
    // A card in the first row is already in view; leave the week switcher showing.
    if (todayTop.current > 0) {
      scrollView.current?.scrollTo({ y: daysTop.current + todayTop.current, animated: false });
    }
  }

  const store = useAppStore();
  const menuItems = useTable('menuItems');
  const mealsOut = useTable('mealsOut');
  const recipes = useTable('recipes');
  const showBreakfast = useValue('showBreakfast');
  const showDinner = useValue('showDinner');
  const { width } = useWindowDimensions();
  const columns = weekColumns(Math.min(width, GRID_MAX_WIDTH));
  const cellStyle = useMemo((): ViewStyle => ({ width: `${100 / columns}%` }), [columns]);

  const dishes = useMemo(
    () => weekDishesFromTables(weekStart, { menuItems, recipes }),
    [weekStart, menuItems, recipes],
  );
  const mealsOutOfWeek = useMemo(
    () => weekMealsOutFromTables(weekStart, mealsOut),
    [weekStart, mealsOut],
  );
  const week = useMemo(
    () => planWeek(dishes, { showBreakfast, showDinner }, mealsOutOfWeek),
    [dishes, showBreakfast, showDinner, mealsOutOfWeek],
  );
  const todayIndex = dayIndexOf(weekStart, today);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScrollView
        ref={scrollView}
        contentContainerClassName="w-full self-center px-4 pb-6 pt-6"
        contentContainerStyle={CONTENT_STYLE}
      >
        <VStack space="md" className="px-1.5 pb-4">
          <Heading size="2xl">{es.menu.title}</Heading>
          <WeekSwitcher weekStart={weekStart} today={today} onChange={setWeekStart} />
          {dishes.length === 0 ? (
            <Text className="text-muted-foreground">{es.menu.emptyWeek(es.menu.addDish)}</Text>
          ) : null}
        </VStack>
        <View
          className="flex-row flex-wrap"
          onLayout={(event) => {
            daysTop.current = event.nativeEvent.layout.y;
            scrollToTodayWhenReady();
          }}
        >
          {week.map((plannedDay) => (
            <View
              key={plannedDay.day}
              style={cellStyle}
              className="p-1.5"
              onLayout={
                plannedDay.day === todayIndex
                  ? (event) => {
                      // On phones today can be several cards down; start there.
                      todayTop.current = event.nativeEvent.layout.y;
                      scrollToTodayWhenReady();
                    }
                  : undefined
              }
            >
              <DayCard
                weekStart={weekStart}
                plannedDay={plannedDay}
                isToday={plannedDay.day === todayIndex}
                onSetMealOut={(day, meal, out) => setMealOut(store, weekStart, day, meal, out)}
              />
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
