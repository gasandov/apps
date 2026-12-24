import { Link } from 'expo-router';

import { DishRow } from '@/components/menu/dish-row';
import { Icon } from '@/components/icon';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import type { Meal, PlannedDay } from '@/lib/menu';
import { dayLabel } from '@/lib/week';

type DayCardProps = Readonly<{
  weekStart: string;
  plannedDay: PlannedDay;
  isToday: boolean;
  /** On a past week: shows the day without any way to change it. */
  readOnly?: boolean;
  onSetMealOut: (day: number, meal: Meal, out: boolean) => void;
}>;

/** One day of the menu: its date, each visible meal with its dishes, and "Agregar platillo". */
export function DayCard({
  weekStart,
  plannedDay,
  isToday,
  readOnly = false,
  onSetMealOut,
}: DayCardProps) {
  const label = dayLabel(weekStart, plannedDay.day);
  // With only lunch on, the meal's name adds nothing, so it is left out.
  const showMealNames = plannedDay.meals.length > 1;
  return (
    <VStack
      space="sm"
      className={`rounded-xl border p-4 ${isToday ? 'border-primary bg-accent/40' : 'border-border bg-card'}`}
    >
      <HStack space="sm" className="items-center">
        <Heading size="md" className="flex-1">
          {label}
        </Heading>
        {isToday ? (
          <Text
            size="sm"
            bold
            className="rounded-full bg-primary px-2.5 py-0.5 text-primary-foreground"
          >
            {es.menu.today}
          </Text>
        ) : null}
      </HStack>
      {plannedDay.meals.map(({ meal, dishes, eatingOut }) => (
        <VStack key={meal} space="xs">
          {showMealNames ? (
            <Text size="sm" bold className="uppercase tracking-wide text-muted-foreground">
              {es.menu.meals[meal]}
            </Text>
          ) : null}
          {dishes.length === 0 ? (
            <HStack space="sm" className="min-h-11 items-center">
              <Text size="sm" className="flex-1 text-muted-foreground">
                {eatingOut ? es.menu.eatingOut : es.menu.noDishes}
              </Text>
              {readOnly ? null : (
                <Button
                  variant="ghost"
                  size="sm"
                  className="min-h-11"
                  accessibilityLabel={(eatingOut
                    ? es.menu.clearEatingOutLabel
                    : es.menu.markEatingOutLabel)(label, es.menu.meals[meal])}
                  onPress={() => onSetMealOut(plannedDay.day, meal, !eatingOut)}
                >
                  <ButtonText>
                    {eatingOut ? es.menu.clearEatingOut : es.menu.markEatingOut}
                  </ButtonText>
                </Button>
              )}
            </HStack>
          ) : (
            dishes.map((dish) => <DishRow key={dish.id} dish={dish} readOnly={readOnly} />)
          )}
        </VStack>
      ))}
      {readOnly ? null : (
        <Link
          href={{ pathname: '/menu/add', params: { week: weekStart, day: String(plannedDay.day) } }}
          asChild
        >
          <Button
            variant="outline"
            className="min-h-11 self-end"
            accessibilityLabel={es.menu.addDishTo(label)}
          >
            <Icon name="plus" size={18} colorClassName="accent-foreground" />
            <ButtonText>{es.menu.addDish}</ButtonText>
          </Button>
        </Link>
      )}
    </VStack>
  );
}
