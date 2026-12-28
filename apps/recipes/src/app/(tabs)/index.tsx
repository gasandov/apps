import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { TextField } from '@/components/fields/text-field';
import { Icon } from '@/components/icon';
import {
  GRID_PADDING_CLASS,
  PAGE_PADDING_CLASS,
  PAGE_WIDTH_CLASS,
  pageWidth,
} from '@/components/page-width';
import { useAddRecipe } from '@/components/recipes/add/add-recipe-provider';
import { RecipeCard } from '@/components/recipes/recipe-card';
import { RecipeFiltersPanel } from '@/components/recipes/recipe-filters-panel';
import { SafeAreaView } from '@/components/safe-area-view';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { recipeSubtitle, recipeTimeLabel } from '@/lib/recipe-details';
import {
  activeFilterCount,
  distinctChoices,
  emptyReason,
  type EmptyReason,
  filterRecipes,
  NO_FILTERS,
  type RecipeFilters,
  withAvailableChoices,
} from '@/lib/recipe-filters';
import { gridColumns } from '@/lib/recipe-grid';
import { searchRecipes } from '@/lib/recipe-search';
import { useDeletedRecipes, useRecipes, useTable } from '@/store/hooks';
import { filterableRecipesFromTables } from '@/store/recipes';

/** The message shown when the list is empty, by why it is empty. */
function emptyMessage(reason: EmptyReason, query: string) {
  switch (reason) {
    case 'noRecipes':
      return es.recipes.empty(es.recipeActions.add);
    case 'noSearchResults':
      return es.recipes.noResults(query.trim());
    case 'noFavorites':
      return es.recipeFilters.noFavorites(es.favorites.add);
    case 'noFilterResults':
      return es.recipeFilters.noResults;
    case 'noFilterAndSearchResults':
      return es.recipeFilters.noResultsWithSearch;
  }
}

export default function RecipesScreen() {
  const recipes = useRecipes();
  const deletedCount = useDeletedRecipes().length;
  const recipeIngredients = useTable('recipeIngredients');
  const favorites = useTable('favorites');
  const openAddRecipe = useAddRecipe();
  const [query, setQuery] = useState('');
  const [chosenFilters, setFilters] = useState<RecipeFilters>(NO_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const { width } = useWindowDimensions();
  const columns = gridColumns(pageWidth(width));
  const cellStyle = useMemo((): ViewStyle => ({ width: `${100 / columns}%` }), [columns]);

  const all = useMemo(
    () => filterableRecipesFromTables({ recipes, recipeIngredients, favorites }),
    [recipes, recipeIngredients, favorites],
  );
  const cuisines = useMemo(() => distinctChoices(all.map((recipe) => recipe.cuisine)), [all]);
  const courses = useMemo(() => distinctChoices(all.map((recipe) => recipe.course)), [all]);
  // A cuisine or course whose last recipe was edited or deleted no longer filters.
  const filters = useMemo(
    () => withAvailableChoices(chosenFilters, cuisines, courses),
    [chosenFilters, cuisines, courses],
  );
  const results = useMemo(
    () => searchRecipes(filterRecipes(all, filters), query),
    [all, filters, query],
  );
  const hasRecipes = all.length > 0;
  const filterCount = activeFilterCount(filters);
  // Zero results have their own message.
  const showCount = results.length > 0 && (filterCount > 0 || query.trim() !== '');

  function changeFilters(changes: Partial<RecipeFilters>) {
    setFilters({ ...filters, ...changes });
  }

  // The header scrolls with the list, so the filters never squeeze the results.
  const header = (
    <VStack space="md" className="px-1.5 pb-2 pt-6">
      <VStack>
        {hasRecipes ? (
          <Text size="sm" className="text-muted-foreground">
            {es.recipes.count(all.length)}
          </Text>
        ) : null}
        <Heading size="2xl">{es.recipes.title}</Heading>
      </VStack>
      {hasRecipes ? (
        <>
          <TextField
            icon="magnifying-glass"
            value={query}
            onChangeText={setQuery}
            placeholder={es.recipes.searchPlaceholder}
            aria-label={es.recipes.searchLabel}
            autoCorrect={false}
            returnKeyType="search"
          />
          <View>
            <VStack space="md">
              <HStack space="sm" className="flex-wrap items-center">
                <Link href="/recipes/cook" asChild>
                  <Button size="sm" variant="outline" className="min-h-11 self-start">
                    <ButtonText>{es.cookWith.open}</ButtonText>
                  </Button>
                </Link>
                <Button
                  variant="outline"
                  className="min-h-11"
                  aria-expanded={showFilters}
                  onPress={() => setShowFilters((shown) => !shown)}
                >
                  <ButtonText>{es.recipeFilters.toggle(filterCount)}</ButtonText>
                  <Icon
                    name={showFilters ? 'chevron-up' : 'chevron-down'}
                    size={14}
                    colorClassName="accent-foreground"
                  />
                </Button>
                {/* Outside the panel, so filters can be cleared while it is closed. */}
                {filterCount > 0 ? (
                  <Button
                    variant="link"
                    className="min-h-11"
                    onPress={() => setFilters(NO_FILTERS)}
                  >
                    <ButtonText>{es.recipeFilters.clear}</ButtonText>
                  </Button>
                ) : null}
              </HStack>
              {showFilters ? (
                <RecipeFiltersPanel
                  filters={filters}
                  cuisines={cuisines}
                  courses={courses}
                  onChange={changeFilters}
                />
              ) : null}
            </VStack>
            {/* Always mounted, so screen readers announce the count when it appears. */}
            <View aria-live="polite" className={showCount ? 'pt-3' : ''}>
              {showCount ? (
                <Text size="sm" className="text-muted-foreground">
                  {es.recipeFilters.resultsCount(results.length, all.length)}
                </Text>
              ) : null}
            </View>
          </View>
        </>
      ) : null}
      {results.length === 0 ? (
        // Shown in the header, not FlatList's ListEmptyComponent, which crashes on web with styled children.
        <Text className="py-4 text-muted-foreground">
          {emptyMessage(emptyReason(hasRecipes, filters, query), query)}
        </Text>
      ) : null}
      {hasRecipes ? null : (
        <Button className="min-h-11 self-start" onPress={() => openAddRecipe()}>
          <ButtonText>{es.recipeActions.add}</ButtonText>
        </Button>
      )}
    </VStack>
  );

  // After the results, so it is also there when a search doesn't find a deleted recipe.
  const footer =
    deletedCount === 0 ? undefined : (
      <View className="px-1.5 pt-4">
        <Link href="/recipes/deleted" asChild>
          <Button variant="link" className="min-h-12 shrink self-start px-0">
            <Icon name="trash-can" outline size={16} colorClassName="accent-muted-foreground" />
            <ButtonText className="shrink">{es.deletedRecipes.link(deletedCount)}</ButtonText>
          </Button>
        </Link>
      </View>
    );

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <FlatList
        // A FlatList can't change its column count in place, so a new count remounts it.
        key={`grid-${columns}`}
        data={results}
        numColumns={columns}
        keyExtractor={(recipe) => recipe.id}
        keyboardShouldPersistTaps="handled"
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        contentContainerClassName={`w-full self-center ${GRID_PADDING_CLASS} pb-28 ${PAGE_WIDTH_CLASS}`}
        renderItem={({ item }) => {
          const row = recipes[item.id];
          return (
            // A fixed share of the row, not flex-1, so a lone last card keeps its size.
            <View style={cellStyle} className="p-1.5">
              <RecipeCard
                id={item.id}
                title={item.title}
                subtitle={row === undefined ? '' : recipeSubtitle(row)}
                time={row === undefined ? '' : recipeTimeLabel(row)}
                photoUri={row?.photoUri ?? ''}
                favorite={item.favorite}
              />
            </View>
          );
        }}
      />
      {/* Floating so it stays within thumb reach however far the list is scrolled. */}
      {/* Centered like the grid, with the page's side padding, so the button lines up
          with the search bar's right edge at any width. */}
      <View pointerEvents="box-none" className="absolute inset-x-0 bottom-4 items-center">
        <View
          pointerEvents="box-none"
          className={`w-full flex-row items-center justify-end gap-3 ${PAGE_PADDING_CLASS} ${PAGE_WIDTH_CLASS}`}
        >
          <Button
            className="min-h-14 w-14 rounded-xl px-0 shadow-lg"
            aria-label={es.recipeActions.add}
            onPress={() => openAddRecipe()}
          >
            <Icon name="plus" size={22} colorClassName="accent-primary-foreground" />
          </Button>
        </View>
      </View>
    </SafeAreaView>
  );
}
