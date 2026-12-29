import { type ComponentRef, useMemo, useRef, useState } from 'react';
import { ScrollView, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { ChefMenuSheet } from '@/components/chef/chef-menu-sheet';
import { RandomMenuSheet } from '@/components/menu/random-menu-sheet';
import { DayCard } from '@/components/menu/day-card';
import { WeekStrip } from '@/components/menu/week-strip';
import { WeekSwitcher } from '@/components/menu/week-switcher';
import { Icon } from '@/components/icon';
import { GRID_PADDING_CLASS, PAGE_WIDTH_CLASS, pageWidth } from '@/components/page-width';
import { SafeAreaView } from '@/components/safe-area-view';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useShownWeek } from '@/hooks/use-shown-week';
import { es } from '@/i18n/es';
import { planWeek, weekColumns } from '@/lib/menu';
import { dayIndexOf, isPastWeek, weekRangeLabel } from '@/lib/week';
import { useRecipes, useTable, useValue } from '@/store/hooks';
import { clearWeek, setMealOut, weekDishesFromTables, weekMealsOutFromTables } from '@/store/menus';
import { useAppStore } from '@/store/store-provider';

/** The menu action whose sheet or dialog is open, and the week it changes. */
type OpenedAction = Readonly<{ action: 'chef' | 'random' | 'clear'; weekStart: string }>;

/** The line under the week: that it is over, or how to start an empty one. */
function messageOfWeek(isPast: boolean, hasPlans: boolean, hasDishes: boolean): string | null {
  if (isPast) {
    return hasPlans ? es.menu.pastWeek : es.menu.pastWeekEmpty;
  }
  return hasDishes ? null : es.menu.emptyWeek(es.menu.addDish);
}

export default function MenuScreen() {
  const { today, weekStart, setWeekStart } = useShownWeek();
  const isPast = isPastWeek(weekStart, today);
  const todayIndex = dayIndexOf(weekStart, today);
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  // True until today's card has been scrolled to, once, when the screen first opens.
  const [startsAtToday, setStartsAtToday] = useState(true);
  // Where the day cards start in the scrolled content, and where each card
  // sits among them; layout events can arrive in either order. Refs, because they
  // come in the same moment: with state, the first scroll would be a render late.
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
    if (!startsAtToday || daysTop.current === undefined || today === undefined) {
      return;
    }
    setStartsAtToday(false);
    // A card in the first row is already in view; leave the week switcher showing.
    // An empty week stays at the top too, where the menu can be generated.
    if (today > 0 && hasPlans) {
      scrollToDay(todayIndex ?? 0, false);
    }
  }

  const store = useAppStore();
  // Tied to its week: if that week ends while a sheet is open, the sheet closes
  // instead of changing the next week.
  const [opened, setOpened] = useState<OpenedAction | null>(null);
  const openAction = opened?.weekStart === weekStart && !isPast ? opened.action : null;
  const menuItems = useTable('menuItems');
  const mealsOut = useTable('mealsOut');
  const recipes = useRecipes();
  const showBreakfast = useValue('showBreakfast');
  const showDinner = useValue('showDinner');
  const { width } = useWindowDimensions();
  const columns = weekColumns(pageWidth(width));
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

  const hasPlans = dishes.length > 0 || mealsOutOfWeek.size > 0;
  const plannedDays = useMemo(
    () =>
      new Set(
        week
          .filter((day) => day.meals.some((meal) => meal.dishes.length > 0 || meal.eatingOut))
          .map((day) => day.day),
      ),
    [week],
  );

  const weekMessage = messageOfWeek(isPast, hasPlans, dishes.length > 0);

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScrollView
        ref={scrollView}
        contentContainerClassName={`w-full self-center ${GRID_PADDING_CLASS} pb-6 pt-6 ${PAGE_WIDTH_CLASS}`}
      >
        <VStack space="md" className="px-1.5 pb-4">
          <Heading size="2xl">{es.menu.title}</Heading>
          <WeekSwitcher weekStart={weekStart} today={today} onChange={setWeekStart} />
          <WeekStrip
            weekStart={weekStart}
            todayIndex={todayIndex}
            plannedDays={plannedDays}
            onSelectDay={(day) => scrollToDay(day, true)}
          />
          {weekMessage === null ? null : (
            <Text className="text-muted-foreground">{weekMessage}</Text>
          )}
          {isPast ? null : (
            <View
              role="group"
              aria-label={es.menu.generateGroup}
              className="flex-row flex-wrap gap-2"
            >
              {/* An empty week has one clear next step, so CHEF stands out there. */}
              <Button
                variant={hasPlans ? 'outline' : 'default'}
                className="min-h-11 grow md:grow-0"
                onPress={() => setOpened({ action: 'chef', weekStart })}
              >
                <ButtonText>{es.menu.generateWithChef}</ButtonText>
              </Button>
              <Button
                variant="outline"
                className="min-h-11 grow md:grow-0"
                onPress={() => setOpened({ action: 'random', weekStart })}
              >
                <ButtonText>{es.menu.generateRandom}</ButtonText>
              </Button>
            </View>
          )}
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
                readOnly={isPast}
                onSetMealOut={(day, meal, out) => setMealOut(store, weekStart, day, meal, out)}
              />
            </View>
          ))}
        </View>
        {/* After the last day, away from the buttons that fill the week. */}
        {hasPlans && !isPast ? (
          <Button
            variant="ghost"
            className="mx-1.5 mt-2 min-h-11 self-start"
            onPress={() => setOpened({ action: 'clear', weekStart })}
          >
            <Icon name="trash-can" outline size={16} colorClassName="accent-destructive" />
            <ButtonText>{es.menu.clear}</ButtonText>
          </Button>
        ) : null}
      </ScrollView>
      <ConfirmDialog
        visible={openAction === 'clear'}
        title={es.menu.clearTitle(weekRangeLabel(weekStart, today))}
        message={es.menu.clearMessage}
        confirmLabel={es.menu.clearConfirm}
        cancelLabel={es.menu.cancel}
        destructive
        onCancel={() => setOpened(null)}
        onConfirm={() => {
          setOpened(null);
          clearWeek(store, weekStart);
        }}
      />
      <ChefMenuSheet
        visible={openAction === 'chef'}
        weekStart={weekStart}
        dishes={dishes}
        mealsOut={mealsOutOfWeek}
        showBreakfast={showBreakfast}
        showDinner={showDinner}
        onClose={() => setOpened(null)}
      />
      <RandomMenuSheet
        visible={openAction === 'random'}
        weekStart={weekStart}
        dishes={dishes}
        mealsOut={mealsOutOfWeek}
        showBreakfast={showBreakfast}
        showDinner={showDinner}
        onClose={() => setOpened(null)}
      />
    </SafeAreaView>
  );
}
