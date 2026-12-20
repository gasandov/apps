import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { DishForm } from '@/components/menu/dish-form';
import { RecipeThumbnail } from '@/components/menu/recipe-thumbnail';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { es } from '@/i18n/es';
import { type MenuDish, visibleMeals } from '@/lib/menu';
import { MAX_SERVINGS } from '@/lib/servings';
import { isWeekStart } from '@/lib/week';
import { useTable, useValue } from '@/store/hooks';
import { dishFromTables, removeDish, updateDish, type DishPlacement } from '@/store/menus';
import { useAppStore } from '@/store/store-provider';

export default function DishScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const store = useAppStore();
  const menuItems = useTable('menuItems');
  const recipes = useTable('recipes');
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

  if (shown === undefined) {
    return (
      <VStack space="md" className="flex-1 bg-background p-6">
        <Stack.Screen options={{ title: es.dishForm.editTitle }} />
        <Text>{es.dishForm.notFound}</Text>
        <Button className="min-h-11 self-end" onPress={goBack}>
          <ButtonText>{es.dishForm.goToMenu}</ButtonText>
        </Button>
      </VStack>
    );
  }

  function leave(change: () => void) {
    if (leavingWith !== undefined) {
      return; // A second tap while the screen closes.
    }
    setLeavingWith(shown);
    goBack();
    change();
  }

  return (
    <DishEditor
      key={shown.dish.id}
      dish={shown.dish}
      weekStart={shown.weekStart}
      onCancel={goBack}
      onSave={(placement) => leave(() => updateDish(store, id, placement))}
      onRemove={() => leave(() => removeDish(store, id))}
    />
  );
}

type DishEditorProps = Readonly<{
  dish: MenuDish;
  weekStart: string;
  onCancel: () => void;
  onSave: (placement: DishPlacement) => void;
  onRemove: () => void;
}>;

function DishEditor({ dish, weekStart, onCancel, onSave, onRemove }: DishEditorProps) {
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
  const batchServings = Math.min(MAX_SERVINGS, placement.servings * placement.days);
  const servingsText = es.recipeDetail.servingsValue(batchServings);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="w-full max-w-2xl self-center gap-6 p-6"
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
            params: { id: dish.recipeId, servings: String(batchServings) },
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
      <VStack space="md">
        <Button className="min-h-11" onPress={() => onSave(placement)}>
          <ButtonText>{strings.save}</ButtonText>
        </Button>
        <Button variant="outline" className="min-h-11" onPress={onCancel}>
          <ButtonText>{strings.cancel}</ButtonText>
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
