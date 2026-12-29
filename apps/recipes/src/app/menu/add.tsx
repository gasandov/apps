import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { DishForm } from '@/components/menu/dish-form';
import { MenuNotice } from '@/components/menu/menu-notice';
import { RecipePicker } from '@/components/menu/recipe-picker';
import { RecipeThumbnail } from '@/components/menu/recipe-thumbnail';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { useToday } from '@/hooks/use-today';
import { es } from '@/i18n/es';
import { courseForRecipe, findRepeatedDish, visibleMeals } from '@/lib/menu';
import { stepServings } from '@/lib/servings';
import { newId } from '@/lib/uuid';
import { dayLabel, isPastWeek, parseDayParam, parseWeekParam } from '@/lib/week';
import { useRecipes, useTable, useValue } from '@/store/hooks';
import { addDish, type DishPlacement, weekDishesFromTables } from '@/store/menus';
import { defaultDeps } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

export default function AddDishScreen() {
  const params = useLocalSearchParams<{ week?: string; day?: string }>();
  const today = useToday();
  const [weekStart] = useState(() => parseWeekParam(params.week, today));
  const day = parseDayParam(params.day);
  // Known from the start, so that a second tap while the screen closes can't add the dish twice.
  const [dishId] = useState(newId);
  const [addFailed, setAddFailed] = useState(false);
  const store = useAppStore();
  const goBack = useGoBack('/menu');
  const recipes = useRecipes();
  const menuItems = useTable('menuItems');
  const showBreakfast = useValue('showBreakfast');
  const showDinner = useValue('showDinner');
  const [recipeId, setRecipeId] = useState<string>();
  const [placement, setPlacement] = useState<DishPlacement>({
    day,
    meal: 'lunch',
    course: 'main',
    servings: 4,
    days: 1,
  });
  const recipe = recipeId === undefined ? undefined : recipes[recipeId];
  const strings = es.dishForm;
  const repeated =
    recipeId === undefined
      ? undefined
      : findRepeatedDish(weekDishesFromTables(weekStart, { menuItems, recipes }), {
          recipeId,
          ...placement,
        });

  if (isPastWeek(weekStart, today)) {
    return <MenuNotice title={strings.addTitle} message={es.menu.pastWeek} />;
  }

  if (recipeId === undefined || recipe === undefined) {
    return (
      <>
        <Stack.Screen options={{ title: strings.addTitle }} />
        <RecipePicker
          subtitle={es.dishForm.forDay(dayLabel(weekStart, placement.day))}
          onPick={(id) => {
            const picked = recipes[id];
            setRecipeId(id);
            setPlacement((current) => ({
              ...current,
              course: courseForRecipe(picked?.course ?? ''),
              servings: stepServings(picked?.baseServings ?? 4, 0),
            }));
          }}
        />
      </>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-6 pb-6 pt-4`}
    >
      <Stack.Screen options={{ title: strings.addTitle }} />
      <HStack space="md" className="items-center">
        <RecipeThumbnail recipeId={recipeId} photoUri={recipe.photoUri} />
        <Heading size="lg" className="flex-1">
          {recipe.title}
        </Heading>
        {/* Next to the recipe it changes, not on a line of its own. */}
        <Button variant="outline" className="min-h-11" onPress={() => setRecipeId(undefined)}>
          <ButtonText>{strings.changeRecipe}</ButtonText>
        </Button>
      </HStack>
      <DishForm
        weekStart={weekStart}
        value={placement}
        meals={visibleMeals({ showBreakfast, showDinner }, [placement.meal])}
        hideCourse={recipe.course.trim() !== ''}
        onChange={setPlacement}
      />
      {repeated === undefined ? null : (
        <Text className="text-destructive">{strings.repeated(recipe.title)}</Text>
      )}
      {addFailed ? (
        <Text className="text-destructive" role="alert">
          {strings.addFailed}
        </Text>
      ) : null}
      <VStack space="md">
        <Button
          className="min-h-11"
          isDisabled={repeated !== undefined}
          onPress={() => {
            if (store.hasRow('menuItems', dishId)) {
              return;
            }
            const deps = { ...defaultDeps, newId: () => dishId };
            try {
              addDish(store, { ...placement, weekStart, recipeId }, deps);
            } catch (error) {
              console.error('The dish could not be added', error);
              if (!store.hasRow('menuItems', dishId)) {
                setAddFailed(true);
                return;
              }
            }
            goBack();
          }}
        >
          <ButtonText>{strings.add}</ButtonText>
        </Button>
        <Button variant="outline" className="min-h-11" onPress={goBack}>
          <ButtonText>{strings.cancel}</ButtonText>
        </Button>
      </VStack>
    </ScrollView>
  );
}
