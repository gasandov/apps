import { useMemo, useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';

import { TurnstileHost } from '@/components/chef/turnstile-host';
import { ServingsStepper } from '@/components/recipes/servings-stepper';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useChefMenu } from '@/hooks/use-chef-menu';
import { es } from '@/i18n/es';
import {
  buildPreferences,
  itemsForEmptyMeals,
  occupiedMeals,
  toMenuRecipes,
} from '@/lib/chef/menu-plan';
import type { MenuItem } from '@/lib/chef/types';
import { type Meal, MEALS, type MenuDish } from '@/lib/menu';
import { distinctChoices } from '@/lib/recipe-filters';
import { dayLabel } from '@/lib/week';
import { type ApplyMode, applyChefMenu, menuRecipesFromStore } from '@/store/chef-menu';
import { useAppStore } from '@/store/store-provider';

type ChefMenuSheetProps = Readonly<{
  visible: boolean;
  weekStart: string;
  /** The week's dishes and «Comemos fuera» marks, to tell which meals are free. */
  dishes: readonly MenuDish[];
  mealsOut: ReadonlySet<string>;
  showBreakfast: boolean;
  showDinner: boolean;
  onClose: () => void;
}>;

const DEFAULT_SERVINGS = 4;

/** Multi-choice chip row: unlike ChoiceChips, any number can be on. */
function ToggleChips({
  label,
  options,
  selected,
  onToggle,
}: Readonly<{
  label: string;
  options: readonly { value: string; label: string; locked?: boolean }[];
  selected: readonly string[];
  onToggle: (value: string) => void;
}>) {
  return (
    <VStack space="xs">
      <Text bold>{label}</Text>
      <View role="group" aria-label={label} className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const checked = selected.includes(option.value);
          return (
            <Button
              key={option.value}
              size="sm"
              variant={checked ? 'default' : 'outline'}
              className="min-h-11 min-w-11"
              role="checkbox"
              aria-checked={checked}
              isDisabled={option.locked}
              onPress={() => onToggle(option.value)}
            >
              <ButtonText>{option.label}</ButtonText>
            </Button>
          );
        })}
      </View>
    </VStack>
  );
}

function toggled(list: readonly string[], value: string): string[] {
  return list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value];
}

/** «Generar con CHEF»: preferences, then CHEF's proposal as a preview, then apply to the week. */
export function ChefMenuSheet({
  visible,
  weekStart,
  dishes,
  mealsOut,
  showBreakfast,
  showDinner,
  onClose,
}: ChefMenuSheetProps) {
  const store = useAppStore();
  const { pending, error, reply, generate, reset } = useChefMenu(visible);
  const [cuisines, setCuisines] = useState<string[]>([]);
  const [extraMeals, setExtraMeals] = useState<string[]>([
    ...(showBreakfast ? ['breakfast'] : []),
    ...(showDinner ? ['dinner'] : []),
  ]);
  const [servings, setServings] = useState(DEFAULT_SERVINGS);
  const [notice, setNotice] = useState<string | null>(null);

  // Read when the sheet opens: recipes don't change while it is showing.
  const recipes = useMemo(() => (visible ? menuRecipesFromStore(store) : []), [store, visible]);
  const cuisineOptions = useMemo(
    () => distinctChoices(recipes.map((recipe) => recipe.cuisine)),
    [recipes],
  );
  const titles = new Map(recipes.map((recipe) => [recipe.id, recipe.title]));
  const weekHasDishes = dishes.length > 0 || mealsOut.size > 0;

  function close() {
    reset();
    setNotice(null);
    onClose();
  }

  function ask() {
    const meals = MEALS.filter((meal) => meal === 'lunch' || extraMeals.includes(meal));
    generate({
      recipes: toMenuRecipes(recipes),
      preferences: buildPreferences({ meals, servings, cuisines }),
    });
  }

  function apply(mode: ApplyMode) {
    if (!reply) return;
    const items: readonly MenuItem[] =
      mode === 'fill'
        ? itemsForEmptyMeals(reply.items, occupiedMeals(dishes, mealsOut))
        : reply.items;
    if (items.length === 0) {
      setNotice(es.chef.menu.nothingToFill);
      return;
    }
    applyChefMenu(store, weekStart, items, mode);
    close();
  }

  const mealOptions: readonly { value: Meal; label: string; locked: boolean }[] = MEALS.map(
    (meal) => ({ value: meal, label: es.menu.meals[meal], locked: meal === 'lunch' }),
  );
  const previewDays = reply
    ? [...new Set(reply.items.map((item) => item.day))].sort((a, b) => a - b)
    : [];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <View className="flex-1 items-center justify-center bg-black/50 p-4">
        <VStack
          space="md"
          className="max-h-full w-full max-w-lg rounded-lg bg-background p-5"
          role="dialog"
          aria-modal
          aria-label={reply ? es.chef.menu.previewTitle : es.chef.menu.title}
        >
          <Heading size="lg">{reply ? es.chef.menu.previewTitle : es.chef.menu.title}</Heading>
          <ScrollView className="grow-0">
            {reply ? (
              <VStack space="md">
                <Text>{reply.note}</Text>
                {previewDays.map((day) => (
                  <VStack key={day} space="xs">
                    <Text bold>{dayLabel(weekStart, day)}</Text>
                    {reply.items
                      .filter((item) => item.day === day)
                      .map((item) => (
                        <Text
                          key={`${item.meal}-${item.recipeId}`}
                          className="text-muted-foreground"
                        >
                          {`${es.menu.meals[item.meal]}: ${es.chef.menu.dishLine(
                            titles.get(item.recipeId) ?? '',
                            es.recipeDetail.servingsValue(item.servings),
                          )}`}
                        </Text>
                      ))}
                  </VStack>
                ))}
                {weekHasDishes ? <Text bold>{es.chef.menu.weekHasDishes}</Text> : null}
                {notice ? <Text className="text-destructive">{notice}</Text> : null}
              </VStack>
            ) : (
              <VStack space="lg">
                {recipes.length === 0 ? (
                  <Text>{es.chef.menu.noRecipes}</Text>
                ) : (
                  <>
                    <Text>{es.chef.menu.intro}</Text>
                    <VStack space="xs">
                      <ToggleChips
                        label={es.chef.menu.cuisines}
                        options={cuisineOptions.map(({ label }) => ({ value: label, label }))}
                        selected={cuisines}
                        onToggle={(value) => setCuisines((list) => toggled(list, value))}
                      />
                      <Text size="sm" className="text-muted-foreground">
                        {es.chef.menu.cuisinesHint}
                      </Text>
                    </VStack>
                    <VStack space="xs">
                      <ToggleChips
                        label={es.chef.menu.meals}
                        options={mealOptions}
                        selected={['lunch', ...extraMeals]}
                        onToggle={(value) => setExtraMeals((list) => toggled(list, value))}
                      />
                      <Text size="sm" className="text-muted-foreground">
                        {es.chef.menu.lunchAlways}
                      </Text>
                    </VStack>
                    <ServingsStepper
                      servings={servings}
                      label={es.chef.menu.servings}
                      onChange={setServings}
                    />
                  </>
                )}
                {error ? <Text className="text-destructive">{es.chef.errors[error]}</Text> : null}
                {pending ? <Text>{es.chef.menu.generating}</Text> : null}
              </VStack>
            )}
          </ScrollView>
          <HStack space="md" className="flex-wrap justify-end">
            {reply ? (
              <>
                <Button variant="outline" className="min-h-11" onPress={close}>
                  <ButtonText>{es.chef.menu.discard}</ButtonText>
                </Button>
                <Button variant="outline" className="min-h-11" onPress={reset}>
                  <ButtonText>{es.chef.menu.back}</ButtonText>
                </Button>
                {weekHasDishes ? (
                  <>
                    <Button variant="outline" className="min-h-11" onPress={() => apply('fill')}>
                      <ButtonText>{es.chef.menu.fillGaps}</ButtonText>
                    </Button>
                    <Button className="min-h-11" onPress={() => apply('replace')}>
                      <ButtonText>{es.chef.menu.replaceWeek}</ButtonText>
                    </Button>
                  </>
                ) : (
                  <Button className="min-h-11" onPress={() => apply('replace')}>
                    <ButtonText>{es.chef.menu.apply}</ButtonText>
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button variant="outline" className="min-h-11" onPress={close}>
                  <ButtonText>{es.chef.menu.cancel}</ButtonText>
                </Button>
                {recipes.length > 0 ? (
                  <Button className="min-h-11" isDisabled={pending} onPress={ask}>
                    <ButtonText>{es.chef.menu.generate}</ButtonText>
                  </Button>
                ) : null}
              </>
            )}
          </HStack>
        </VStack>
      </View>
      {/* Gone as soon as the sheet closes, not after its fade: that ends a check at once. */}
      {visible ? <TurnstileHost /> : null}
    </Modal>
  );
}
