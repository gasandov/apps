import { useMemo, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';

import { ServingsStepper } from '@/components/recipes/servings-stepper';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { itemsForEmptyMeals, occupiedMeals } from '@/lib/chef/menu-plan';
import type { MenuItem } from '@/lib/chef/types';
import { type Meal, MEALS, type MenuDish } from '@/lib/menu';
import { mainDishes, planRandomMenu } from '@/lib/random-menu';
import { dayLabel } from '@/lib/week';
import { type ApplyMode, applyChefMenu, menuRecipesFromStore } from '@/store/chef-menu';
import { useAppStore } from '@/store/store-provider';

type RandomMenuSheetProps = Readonly<{
  visible: boolean;
  weekStart: string;
  dishes: readonly MenuDish[];
  mealsOut: ReadonlySet<string>;
  showBreakfast: boolean;
  showDinner: boolean;
  onClose: () => void;
}>;

const DEFAULT_SERVINGS = 4;

/** «Generar al azar»: a menu from the saved main dishes, no AI, no limits, no account. */
export function RandomMenuSheet({
  visible,
  weekStart,
  dishes,
  mealsOut,
  showBreakfast,
  showDinner,
  onClose,
}: RandomMenuSheetProps) {
  const store = useAppStore();
  const [servings, setServings] = useState(DEFAULT_SERVINGS);
  const [round, setRound] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  const recipes = useMemo(() => (visible ? menuRecipesFromStore(store) : []), [store, visible]);
  const hasMains = mainDishes(recipes).length > 0;
  const items = useMemo(() => {
    const meals = MEALS.filter(
      (meal: Meal) => meal === 'lunch' || (meal === 'breakfast' ? showBreakfast : showDinner),
    );
    return planRandomMenu(recipes, { meals, servings });
    // `round` only makes "Otra propuesta" draw again.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- round is a redraw trigger
  }, [recipes, servings, round, showBreakfast, showDinner]);
  const titles = new Map(recipes.map((recipe) => [recipe.id, recipe.title]));
  const weekHasDishes = dishes.length > 0 || mealsOut.size > 0;
  const previewDays = [...new Set(items.map((item) => item.day))].sort((a, b) => a - b);

  function close() {
    setNotice(null);
    onClose();
  }

  function apply(mode: ApplyMode) {
    const chosen: readonly MenuItem[] =
      mode === 'fill' ? itemsForEmptyMeals(items, occupiedMeals(dishes, mealsOut)) : items;
    if (chosen.length === 0) {
      setNotice(es.randomMenu.nothingToFill);
      return;
    }
    applyChefMenu(store, weekStart, chosen, mode, undefined, 'random');
    close();
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View className="flex-1 items-center justify-center bg-black/50 p-4">
        <VStack
          space="md"
          className="max-h-full w-full max-w-lg rounded-lg bg-background p-5"
          role="dialog"
          aria-modal
          aria-label={es.randomMenu.title}
        >
          <Heading size="lg">{es.randomMenu.title}</Heading>
          <ScrollView className="grow-0">
            {hasMains ? (
              <VStack space="md">
                <Text>{es.randomMenu.intro}</Text>
                <ServingsStepper
                  servings={servings}
                  label={es.chef.menu.servings}
                  onChange={setServings}
                />
                <Text bold>{es.randomMenu.previewTitle}</Text>
                {previewDays.map((day) => (
                  <VStack key={day} space="xs">
                    <Text bold>{dayLabel(weekStart, day)}</Text>
                    {items
                      .filter((item) => item.day === day)
                      .map((item) => (
                        <Text
                          key={`${item.meal}-${item.recipeId}`}
                          className="text-muted-foreground"
                        >
                          {`${es.menu.meals[item.meal]}: ${titles.get(item.recipeId) ?? ''}`}
                        </Text>
                      ))}
                  </VStack>
                ))}
                {weekHasDishes ? <Text bold>{es.randomMenu.weekHasDishes}</Text> : null}
                {notice ? <Text className="text-destructive">{notice}</Text> : null}
              </VStack>
            ) : (
              <Text>{es.randomMenu.noMains}</Text>
            )}
          </ScrollView>
          <HStack space="md" className="flex-wrap justify-end">
            <Button variant="outline" className="min-h-11" onPress={close}>
              <ButtonText>{es.randomMenu.cancel}</ButtonText>
            </Button>
            {hasMains ? (
              <>
                <Button variant="outline" className="min-h-11" onPress={() => setRound(round + 1)}>
                  <ButtonText>{es.randomMenu.another}</ButtonText>
                </Button>
                {weekHasDishes ? (
                  <>
                    <Button variant="outline" className="min-h-11" onPress={() => apply('fill')}>
                      <ButtonText>{es.randomMenu.fillGaps}</ButtonText>
                    </Button>
                    <Button className="min-h-11" onPress={() => apply('replace')}>
                      <ButtonText>{es.randomMenu.replaceWeek}</ButtonText>
                    </Button>
                  </>
                ) : (
                  <Button className="min-h-11" onPress={() => apply('replace')}>
                    <ButtonText>{es.randomMenu.apply}</ButtonText>
                  </Button>
                )}
              </>
            ) : null}
          </HStack>
        </VStack>
      </View>
    </Modal>
  );
}
