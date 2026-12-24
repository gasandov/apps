import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList } from 'react-native';

import { RecipeRow } from '@/components/menu/recipe-row';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Input, InputField } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { recipeDetails } from '@/lib/recipe-details';
import { searchRecipes } from '@/lib/recipe-search';
import { useTable } from '@/store/hooks';
import { filterableRecipesFromTables } from '@/store/recipes';

type RecipePickerProps = Readonly<{
  /** A muted line under the heading, e.g. which day is being planned. */
  subtitle: string;
  onPick: (recipeId: string) => void;
}>;

/** "Elige una receta": a searchable list of saved recipes, favorites included. */
export function RecipePicker({ subtitle, onPick }: RecipePickerProps) {
  const recipes = useTable('recipes');
  const recipeIngredients = useTable('recipeIngredients');
  const favorites = useTable('favorites');
  const [query, setQuery] = useState('');
  const all = useMemo(
    () => filterableRecipesFromTables({ recipes, recipeIngredients, favorites }),
    [recipes, recipeIngredients, favorites],
  );
  const results = useMemo(() => searchRecipes(all, query), [all, query]);
  const strings = es.dishForm;

  const header = (
    <VStack space="md" className="pb-2">
      <VStack space="xs">
        <Heading size="lg">{strings.chooseRecipe}</Heading>
        <Text className="text-muted-foreground">{subtitle}</Text>
      </VStack>
      {all.length === 0 ? (
        <VStack space="md">
          <Text>{strings.noRecipes}</Text>
          <Link href="/recipes/new" asChild>
            <Button className="min-h-11 self-end">
              <ButtonText>{strings.newRecipe}</ButtonText>
            </Button>
          </Link>
        </VStack>
      ) : (
        <Input>
          <InputField
            value={query}
            onChangeText={setQuery}
            placeholder={strings.searchPlaceholder}
            aria-label={strings.searchLabel}
            autoCorrect={false}
            returnKeyType="search"
          />
        </Input>
      )}
      {all.length > 0 && results.length === 0 ? (
        // Shown in the header: FlatList's ListEmptyComponent crashes on web with styled children.
        <Text className="text-muted-foreground">{strings.noResults(query.trim())}</Text>
      ) : null}
    </VStack>
  );

  return (
    <FlatList
      data={results}
      keyExtractor={(recipe) => recipe.id}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={header}
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center pb-6 pt-4`}
      renderItem={({ item }) => {
        const row = recipes[item.id];
        const details = row === undefined ? '' : recipeDetails(row);
        return (
          <RecipeRow
            recipeId={item.id}
            photoUri={row?.photoUri ?? ''}
            title={item.title}
            details={details}
            accessibilityRole="button"
            accessibilityLabel={es.recipes.cardLabel(
              strings.chooseRecipeLabel(item.title),
              details,
            )}
            onPress={() => onPick(item.id)}
          />
        );
      }}
    />
  );
}
