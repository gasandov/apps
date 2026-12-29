import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { DishForm } from '@/components/menu/dish-form';
import { MenuNotice } from '@/components/menu/menu-notice';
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
import { createLock } from '@/lib/lock';
import { type MenuDish, visibleMeals } from '@/lib/menu';
import { batchServings } from '@/lib/servings';
import { isPastWeek, isWeekStart } from '@/lib/week';
import { useRecipes, useTable, useValue } from '@/store/hooks';
import { dishFromTables, removeDish, updateDish, type DishPlacement } from '@/store/menus';
import { useAppStore } from '@/store/store-provider';

export default function DishScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const today = useToday();
  const store = useAppStore();
  const menuItems = useTable('menuItems');
  const recipes = useRecipes();
  const menus = useTable('menus');
  const goBack = useGoBack('/menu');
  const found = useMemo(() => {
    const dish = dishFromTables(id, { menuItems, recipes });
    const weekStart = menus[menuItems[id]?.menuId ?? '']?.weekStart ?? '';
    // A week that isn't a Monday can only come from bad synced data; treat the dish as gone.
    return dish === undefined || !isWeekStart(weekStart) ? undefined : { dish, weekStart };
  }, [id, menuItems, recipes, menus]);
  // Once the dish is saved or removed, the screen keeps showing it as it was
  // while it closes, so it never flashes "not found" for a dish it just removed.
  const [leavingWith, setLeavingWith] = useState<typeof found>();
  const shown = leavingWith ?? found;
  const [hasFailed, setHasFailed] = useState(false);
  // Kept once it works, so a second tap while the screen closes does nothing.
  const [lock] = useState(createLock);

  if (shown === undefined) {
    return <MenuNotice title={es.dishForm.editTitle} message={es.dishForm.notFound} />;
  }

  if (isPastWeek(shown.weekStart, today)) {
    return <MenuNotice title={es.dishForm.editTitle} message={es.menu.pastWeek} />;
  }

  function leave(change: () => void) {
    const giveBack = lock.take();
    if (!giveBack) {
      return;
    }
    setLeavingWith(shown);
    try {
      change();
    } catch (error) {
      console.error('The dish could not be changed', error);
      giveBack();
      setLeavingWith(undefined);
      setHasFailed(true);
      return;
    }
    goBack();
  }

  return (
    <DishEditor
      key={shown.dish.id}
      dish={shown.dish}
      weekStart={shown.weekStart}
      hasFailed={hasFailed}
      onSave={(placement) => leave(() => updateDish(store, id, placement))}
      onRemove={() => leave(() => removeDish(store, id))}
    />
  );
}

type DishEditorProps = Readonly<{
  dish: MenuDish;
  weekStart: string;
  /** The last change could not be saved. */
  hasFailed: boolean;
  onSave: (placement: DishPlacement) => void;
  onRemove: () => void;
}>;

function DishEditor({ dish, weekStart, hasFailed, onSave, onRemove }: DishEditorProps) {
  const showBreakfast = useValue('showBreakfast');
  const showDinner = useValue('showDinner');
  const [placement, setPlacement] = useState<DishPlacement>({
    day: dish.day,
    meal: dish.meal,
    course: dish.course,
    servings: dish.servings,
    days: dish.days,
  });
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const strings = es.dishForm;
  // The recipe is cooked once for every day the dish is eaten, so it opens scaled for all of them.
  const cookedServings = batchServings(placement);
  const servingsText = es.recipeDetail.servingsValue(cookedServings);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-6 pb-6 pt-4`}
    >
      <Stack.Screen options={{ title: strings.editTitle }} />
      <HStack space="md" className="items-center">
        <RecipeThumbnail recipeId={dish.recipeId} photoUri={dish.photoUri} />
        <Heading size="lg" className="flex-1">
          {dish.title}
        </Heading>
        {/* Next to the recipe it opens, not on a line of its own. */}
        <Link
          href={{
            pathname: '/recipes/[id]',
            params: { id: dish.recipeId, servings: String(cookedServings) },
          }}
          asChild
        >
          <Button
            variant="outline"
            className="min-h-11"
            accessibilityLabel={strings.viewRecipeLabel(dish.title, servingsText)}
          >
            <ButtonText>{strings.viewRecipe}</ButtonText>
          </Button>
        </Link>
      </HStack>
      <DishForm
        weekStart={weekStart}
        value={placement}
        meals={visibleMeals({ showBreakfast, showDinner }, [dish.meal, placement.meal])}
        onChange={setPlacement}
      />
      {hasFailed ? (
        <Text className="text-destructive" role="alert">
          {strings.changeFailed}
        </Text>
      ) : null}
      <VStack space="md">
        <Button className="min-h-11" onPress={() => onSave(placement)}>
          <ButtonText>{strings.save}</ButtonText>
        </Button>
        <Button variant="outline" className="min-h-11" onPress={() => setConfirmingRemove(true)}>
          <ButtonText className="text-destructive">{strings.remove}</ButtonText>
        </Button>
      </VStack>
      <ConfirmDialog
        visible={confirmingRemove}
        title={strings.removeTitle}
        message={strings.removeMessage(dish.title)}
        confirmLabel={strings.removeConfirm}
        cancelLabel={strings.cancel}
        destructive
        onCancel={() => setConfirmingRemove(false)}
        onConfirm={() => {
          setConfirmingRemove(false);
          onRemove();
        }}
      />
    </ScrollView>
  );
}
