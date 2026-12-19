import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { AddExtraForm } from '@/components/grocery-list/add-extra-form';
import { GroceryRow } from '@/components/grocery-list/grocery-row';
import { WeekSwitcher } from '@/components/menu/week-switcher';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useShownWeek } from '@/hooks/use-shown-week';
import { es } from '@/i18n/es';
import { groupBySection } from '@/lib/grocery-list';
import {
  addExtraItem,
  clearTicked,
  groceryListFromTables,
  removeExtraItem,
  setItemChecked,
  type GroceryListItem,
} from '@/store/grocery';
import { useTable } from '@/store/hooks';
import { useAppStore } from '@/store/store-provider';

/**
 * Lista de compras: the shown week's list, built from its menu, grouped by
 * store section. Everything is read from the device, so it works offline.
 */
export default function GroceryListScreen() {
  const strings = es.groceryList;
  const store = useAppStore();
  const { today, weekStart, setWeekStart } = useShownWeek();
  const [showBought, setShowBought] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const menuItems = useTable('menuItems');
  const recipes = useTable('recipes');
  const recipeIngredients = useTable('recipeIngredients');
  const ingredients = useTable('ingredients');
  const groceryItems = useTable('groceryItems');
  const items = useMemo(
    () =>
      groceryListFromTables(weekStart, {
        menuItems,
        recipes,
        recipeIngredients,
        ingredients,
        groceryItems,
      }),
    [weekStart, menuItems, recipes, recipeIngredients, ingredients, groceryItems],
  );

  const boughtCount = items.filter((item) => item.cleared).length;
  const tickedCount = items.filter((item) => item.checked && !item.cleared).length;
  const remaining = items.length - boughtCount - tickedCount;
  const sections = groupBySection(showBought ? items : items.filter((item) => !item.cleared));

  function toggle(item: GroceryListItem) {
    setItemChecked(store, weekStart, item, !item.checked);
  }

  function remove(item: GroceryListItem) {
    removeExtraItem(store, item.id);
  }

  function changeWeek(week: string) {
    setWeekStart(week);
    setShowBought(false);
  }

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScrollView
        contentContainerClassName="w-full max-w-2xl self-center px-6 pb-8 pt-6"
        keyboardShouldPersistTaps="handled"
      >
        <VStack space="lg">
          <VStack space="md">
            <Heading size="2xl">{strings.title}</Heading>
            <WeekSwitcher weekStart={weekStart} today={today} onChange={changeWeek} />
          </VStack>

          {items.length === 0 ? (
            <VStack space="sm" className="items-start">
              <Text className="text-muted-foreground">{strings.empty}</Text>
              <Link href="/menu" asChild>
                <Button variant="outline" className="min-h-11">
                  <ButtonText>{strings.goToMenu}</ButtonText>
                </Button>
              </Link>
            </VStack>
          ) : (
            <Text className="text-muted-foreground" aria-live="polite">
              {remaining === 0 ? strings.allBought : strings.remaining(remaining)}
            </Text>
          )}

          <VStack space="xs">
            <Text size="sm" bold>
              {strings.addLabel}
            </Text>
            <AddExtraForm onAdd={(name) => addExtraItem(store, weekStart, { name })} />
          </VStack>

          {sections.map(({ section, items: sectionItems }) => (
            <VStack key={section} space="xs">
              <Heading size="md">{strings.sections[section]}</Heading>
              {sectionItems.map((item) => (
                <GroceryRow
                  key={item.id}
                  item={item}
                  onToggle={toggle}
                  onRemove={item.extra ? remove : undefined}
                />
              ))}
            </VStack>
          ))}

          {tickedCount > 0 || boughtCount > 0 ? (
            <VStack space="sm" className="items-start">
              {tickedCount > 0 ? (
                <Button
                  variant="outline"
                  className="min-h-11"
                  onPress={() => setConfirmClear(true)}
                >
                  <ButtonText>{strings.clearTicked(tickedCount)}</ButtonText>
                </Button>
              ) : null}
              {boughtCount > 0 ? (
                <Button
                  variant="link"
                  className="min-h-11"
                  aria-expanded={showBought}
                  onPress={() => setShowBought((shown) => !shown)}
                >
                  <ButtonText>
                    {showBought ? strings.hideBought : strings.showBought(boughtCount)}
                  </ButtonText>
                </Button>
              ) : null}
            </VStack>
          ) : null}
        </VStack>
      </ScrollView>
      <ConfirmDialog
        visible={confirmClear}
        title={strings.clearTitle}
        message={strings.clearMessage}
        confirmLabel={strings.clearConfirm}
        cancelLabel={strings.clearCancel}
        onConfirm={() => {
          clearTicked(store, weekStart);
          setConfirmClear(false);
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </SafeAreaView>
  );
}
