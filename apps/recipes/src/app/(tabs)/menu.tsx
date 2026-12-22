import { type ComponentRef, useMemo, useRef, useState } from 'react';
import { ScrollView, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { ChefMenuSheet } from '@/components/chef/chef-menu-sheet';
import { RandomMenuSheet } from '@/components/menu/random-menu-sheet';
import { DayCard } from '@/components/menu/day-card';
import { WeekStrip } from '@/components/menu/week-strip';
import { WeekSwitcher } from '@/components/menu/week-switcher';
import { SafeAreaView } from '@/components/safe-area-view';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useShownWeek } from '@/hooks/use-shown-week';
import { es } from '@/i18n/es';
import { planWeek, weekColumns } from '@/lib/menu';
import { GRID_MAX_WIDTH } from '@/lib/recipe-grid';
import { dayIndexOf } from '@/lib/week';
import { useTable, useValue } from '@/store/hooks';
import { clearWeek, setMealOut, weekDishesFromTables, weekMealsOutFromTables } from '@/store/menus';
import { useAppStore } from '@/store/store-provider';

const CONTENT_STYLE = { maxWidth: GRID_MAX_WIDTH };

export default function MenuScreen() {
  const { today, weekStart, setWeekStart } = useShownWeek();
  const todayIndex = dayIndexOf(weekStart, today);
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  // True until today's card has been scrolled to, once, when the screen first opens.
  const scrollToToday = useRef(true);
  // Where the day cards start in the scrolled content, and where each card
  // sits among them; layout events can arrive in either order.
  const daysTop = useRef<number>(undefined);
  const dayTops = useRef<Record<number, number>>({});

  function scrollToDay(day: number, animated: boolean) {
    const top = dayTops.current[day];
    if (daysTop.current !== undefined && top !== undefined) {
      scrollView.current?.scrollTo({ y: daysTop.current + top, animated });
    }
  }

  function scrollToTodayWhenReady() {
    const today = todayIndex === null ? undefined : dayTops.current[todayIndex];
    if (!scrollToToday.current || daysTop.current === undefined || today === undefined) {
      return;
    }
    scrollToToday.current = false;
    // A card in the first row is already in view; leave the week switcher showing.
    if (today > 0) {
      scrollToDay(todayIndex ?? 0, false);
    }
  }

  const store = useAppStore();
  const [chefOpen, setChefOpen] = useState(false);
  const [randomOpen, setRandomOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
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

  const plannedDays = useMemo(
    () =>
      new Set(
        week
          .filter((day) => day.meals.some((meal) => meal.dishes.length > 0 || meal.eatingOut))
          .map((day) => day.day),
      ),
    [week],
  );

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
          <Button
            variant="outline"
            className="min-h-11 self-start"
            onPress={() => setChefOpen(true)}
          >
            <ButtonText>{es.menu.generateWithChef}</ButtonText>
          </Button>
          <Button
            variant="outline"
            className="min-h-11 self-start"
            onPress={() => setRandomOpen(true)}
          >
            <ButtonText>{es.menu.generateRandom}</ButtonText>
          </Button>
          {dishes.length > 0 || mealsOutOfWeek.size > 0 ? (
            <Button
              variant="outline"
              className="min-h-11 self-start"
              onPress={() => setClearOpen(true)}
            >
              <ButtonText className="text-destructive">{es.menu.clear}</ButtonText>
            </Button>
          ) : null}
          <WeekStrip
            weekStart={weekStart}
            todayIndex={todayIndex}
            plannedDays={plannedDays}
            onSelectDay={(day) => scrollToDay(day, true)}
          />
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
              onLayout={(event) => {
                dayTops.current[plannedDay.day] = event.nativeEvent.layout.y;
                // On phones today can be several cards down; start there.
                scrollToTodayWhenReady();
              }}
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
      <ConfirmDialog
        visible={clearOpen}
        title={es.menu.clearTitle}
        message={es.menu.clearMessage}
        confirmLabel={es.menu.clearConfirm}
        cancelLabel={es.menu.cancel}
        destructive
        onCancel={() => setClearOpen(false)}
        onConfirm={() => {
          setClearOpen(false);
          clearWeek(store, weekStart);
        }}
      />
      <ChefMenuSheet
        visible={chefOpen}
        weekStart={weekStart}
        dishes={dishes}
        mealsOut={mealsOutOfWeek}
        showBreakfast={showBreakfast}
        showDinner={showDinner}
        onClose={() => setChefOpen(false)}
      />
      <RandomMenuSheet
        visible={randomOpen}
        weekStart={weekStart}
        dishes={dishes}
        mealsOut={mealsOutOfWeek}
        showBreakfast={showBreakfast}
        showDinner={showDinner}
        onClose={() => setRandomOpen(false)}
      />
    </SafeAreaView>
  );
}
