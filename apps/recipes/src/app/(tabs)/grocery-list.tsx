import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { AddExtraForm } from '@/components/grocery-list/add-extra-form';
import { GroceryRow } from '@/components/grocery-list/grocery-row';
import { WeekSwitcher } from '@/components/menu/week-switcher';
import { SafeAreaView } from '@/components/safe-area-view';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useShownWeek } from '@/hooks/use-shown-week';
import { es } from '@/i18n/es';
import { groupBySection } from '@/lib/grocery-list';
import { weekStartOf } from '@/lib/week';
import {
  addExtraItem,
  clearTicked,
  groceryListFromTables,
  removeExtraItem,
  setItemChecked,
  type GroceryListItem,
} from '@/store/grocery';
import { useRecipes, useTable } from '@/store/hooks';
import { useAppStore } from '@/store/store-provider';

/**
 * Grocery list screen: this week's or a later week's list, built from its menu, grouped by
 * store section. Everything is read from the device, so it works offline.
 */
export default function GroceryListScreen() {
  const strings = es.groceryList;
  const store = useAppStore();
  const { today, weekStart, setWeekStart } = useShownWeek({ keepPast: false });
  const [showBought, setShowBought] = useState(false);
  // The week being cleared, so the dialog closes if that week ends while it is open.
  const [clearingWeek, setClearingWeek] = useState<string | null>(null);

  const menuItems = useTable('menuItems');
  const recipes = useRecipes();
  const recipeIngredients = useTable('recipeIngredients');
  const ingredients = useTable('ingredients');
  const groceryItems = useTable('groceryItems');
  const mealsOut = useTable('mealsOut');
  const items = useMemo(
    () =>
      groceryListFromTables(weekStart, {
        menuItems,
        recipes,
        recipeIngredients,
        ingredients,
        groceryItems,
        mealsOut,
      }),
    [weekStart, menuItems, recipes, recipeIngredients, ingredients, groceryItems, mealsOut],
  );

  const bought = items.filter((item) => item.cleared);
  const tickedCount = items.filter((item) => item.checked && !item.cleared).length;
  const remaining = items.length - bought.length - tickedCount;
  const doneCount = items.length - remaining;
  const sections = groupBySection(items.filter((item) => !item.cleared));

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
        contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center pb-8 pt-6`}
        keyboardShouldPersistTaps="handled"
      >
        <VStack space="lg">
          <VStack space="md">
            <Heading size="2xl">{strings.title}</Heading>
            <WeekSwitcher
              weekStart={weekStart}
              today={today}
              minWeek={weekStartOf(today)}
              onChange={changeWeek}
            />
          </VStack>

          {items.length === 0 ? (
            <Text className="text-muted-foreground">{strings.empty}</Text>
          ) : (
            <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
              <HStack space="md" className="flex-wrap items-center justify-between">
                <Text bold aria-live="polite">
                  {remaining === 0 ? strings.allBought : strings.remaining(remaining)}
                </Text>
                {tickedCount > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onPress={() => setClearingWeek(weekStart)}
                  >
                    <ButtonText>{strings.clearTicked(tickedCount)}</ButtonText>
                  </Button>
                ) : null}
              </HStack>
              {/* Bought and ticked items count as done; the text above says it in words, so screen readers skip the bar. */}
              <View
                aria-hidden
                importantForAccessibility="no-hide-descendants"
                className="h-2 overflow-hidden rounded-full border border-border bg-muted"
              >
                <View
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${(doneCount / items.length) * 100}%` }}
                />
              </View>
            </VStack>
          )}

          <VStack space="xs" className="rounded-xl border border-border bg-card p-4">
            <Text size="sm" bold>
              {strings.addLabel}
            </Text>
            <AddExtraForm onAdd={(name) => addExtraItem(store, weekStart, { name })} />
          </VStack>

          {sections.map(({ section, items: sectionItems }) => (
            <VStack
              key={section}
              space="xs"
              className="rounded-xl border border-border bg-card p-3"
            >
              <Heading size="md" className="px-1">
                {strings.sections[section]}
              </Heading>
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

          {bought.length > 0 ? (
            <VStack space="xs">
              <Button
                variant="link"
                className="min-h-11 self-start"
                aria-expanded={showBought}
                onPress={() => setShowBought((shown) => !shown)}
              >
                <ButtonText>
                  {showBought ? strings.hideBought : strings.showBought(bought.length)}
                </ButtonText>
              </Button>
              {showBought ? (
                <>
                  <Heading size="md">{strings.bought}</Heading>
                  {bought.map((item) => (
                    <GroceryRow
                      key={item.id}
                      item={item}
                      onToggle={toggle}
                      onRemove={item.extra ? remove : undefined}
                    />
                  ))}
                </>
              ) : null}
            </VStack>
          ) : null}
        </VStack>
      </ScrollView>
      <ConfirmDialog
        visible={clearingWeek === weekStart}
        title={strings.clearTitle}
        message={strings.clearMessage}
        confirmLabel={strings.clearConfirm}
        cancelLabel={strings.clearCancel}
        onConfirm={() => {
          clearTicked(store, weekStart);
          setClearingWeek(null);
        }}
        onCancel={() => setClearingWeek(null)}
      />
    </SafeAreaView>
  );
}
