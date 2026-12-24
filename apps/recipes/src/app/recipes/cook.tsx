import { Link } from 'expo-router';
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { RecipeThumbnail } from '@/components/menu/recipe-thumbnail';
import { Pager } from '@/components/pager';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Input, InputField } from '@/components/ui/input';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useChefCook } from '@/hooks/use-chef-cook';
import { es } from '@/i18n/es';
import {
  MAX_COOK_INGREDIENTS,
  MAX_COOK_RECIPES,
  parseIngredientInput,
  parseStaples,
  rankRecipes,
  serializeStaples,
  suggestIngredients,
} from '@/lib/cook-with';
import { paginate } from '@/lib/paginate';
import { useTable, useValue } from '@/store/hooks';
import { filterableRecipesFromTables } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

/** Recipes shown at a time, so a big collection stays quick to draw and to scan. */
const PAGE_SIZE = 10;

/** «Cocinar con lo que tengo»: the user's ingredients, then saved recipes ranked by what is missing. */
export default function CookWithScreen() {
  const recipes = useTable('recipes');
  const recipeIngredients = useTable('recipeIngredients');
  const favorites = useTable('favorites');
  const store = useAppStore();
  const stapleValue = useValue('pantryStaples');
  const staples = useMemo(() => parseStaples(stapleValue), [stapleValue]);
  const chef = useChefCook();
  const [typed, setTyped] = useState('');
  const [typedStaple, setTypedStaple] = useState('');
  const [available, setAvailable] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const scrollView = useRef<ComponentRef<typeof ScrollView>>(null);
  const resultsTop = useRef(0);
  const scrollToResults = useRef(false);
  const strings = es.cookWith;

  const saved = useMemo(
    () => filterableRecipesFromTables({ recipes, recipeIngredients, favorites }),
    [recipes, recipeIngredients, favorites],
  );
  const matches = useMemo(
    () => rankRecipes(saved, available, staples),
    [saved, available, staples],
  );
  const suggestions = useMemo(
    () => suggestIngredients(saved, typed, available),
    [saved, typed, available],
  );

  const shown = paginate(matches, page, PAGE_SIZE);
  const titles = new Map(saved.map((recipe) => [recipe.id, recipe.title]));

  function askChef() {
    chef.ask({
      have: available,
      recipes: matches.slice(0, MAX_COOK_RECIPES).map((match) => {
        const recipe = saved.find((candidate) => candidate.id === match.id);
        return {
          id: match.id,
          title: match.title,
          ingredients: (recipe?.ingredientNames ?? []).slice(0, MAX_COOK_INGREDIENTS),
        };
      }),
    });
  }

  function changeAvailable(next: string[]) {
    setAvailable(next);
    setPage(1);
    chef.reset(); // Old tips were for other ingredients.
  }

  function changePage(next: number) {
    setPage(next);
    scrollToResults.current = true;
  }

  // After the new page is drawn: it can be shorter, and iOS keeps the scroll within the content.
  useEffect(() => {
    if (scrollToResults.current) {
      scrollToResults.current = false;
      scrollView.current?.scrollTo({ y: resultsTop.current, animated: false });
    }
  }, [page]);

  function add(text: string) {
    const added = parseIngredientInput(text, available);
    if (added.length > 0) {
      changeAvailable([...available, ...added]);
    }
    setTyped('');
  }

  function setStaples(next: readonly string[]) {
    store.setValue('pantryStaples', serializeStaples(next));
    setPage(1);
  }

  function addStaples(text: string) {
    setStaples([...staples, ...parseIngredientInput(text, staples)]);
    setTypedStaple('');
  }

  if (saved.length === 0) {
    return (
      <View
        className={`mx-auto w-full flex-1 bg-background pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
      >
        <Text className="text-muted-foreground">{strings.noRecipes}</Text>
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollView}
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-5 pb-6 pt-4`}
      keyboardShouldPersistTaps="handled"
    >
      {/* Its height says where the results start, also when suggestions push them down. A View,
          since VStack is a plain div on web and never calls onLayout. */}
      <View
        className="gap-5"
        onLayout={({ nativeEvent: { layout } }) => {
          resultsTop.current = layout.y + layout.height;
        }}
      >
        <Text className="text-muted-foreground">{strings.intro}</Text>
        <HStack space="sm" className="items-center">
          <Input className="min-h-12 flex-1 rounded-[10px] bg-secondary px-4">
            <InputField
              value={typed}
              onChangeText={setTyped}
              onSubmitEditing={() => add(typed)}
              placeholder={strings.inputPlaceholder}
              aria-label={strings.inputLabel}
              autoCorrect={false}
              returnKeyType="done"
              blurOnSubmit={false}
            />
          </Input>
          <Button className="min-h-12" isDisabled={typed.trim() === ''} onPress={() => add(typed)}>
            <ButtonText>{strings.add}</ButtonText>
          </Button>
        </HStack>
        {suggestions.length > 0 ? (
          <View
            role="group"
            aria-label={strings.suggestionsLabel}
            className="flex-row flex-wrap gap-2"
          >
            {suggestions.map((name) => (
              <Button
                key={name}
                size="sm"
                variant="outline"
                className="min-h-11"
                onPress={() => add(name)}
              >
                <ButtonText>{name}</ButtonText>
              </Button>
            ))}
          </View>
        ) : null}
        {available.length > 0 ? (
          <VStack space="xs">
            <Text bold>{strings.haveTitle}</Text>
            <View className="flex-row flex-wrap gap-2">
              {available.map((name) => (
                <Button
                  key={name}
                  size="sm"
                  className="min-h-11"
                  accessibilityLabel={strings.removeLabel(name)}
                  onPress={() => changeAvailable(available.filter((item) => item !== name))}
                >
                  <ButtonText>{`${name} ✕`}</ButtonText>
                </Button>
              ))}
            </View>
          </VStack>
        ) : null}
      </View>
      {available.length === 0 ? (
        <Text className="text-muted-foreground">{strings.pickSome}</Text>
      ) : (
        <VStack space="sm">
          <Text bold>
            {matches.length === 0 ? strings.noMatches : strings.resultsCount(matches.length)}
          </Text>
          {matches.length > 0 ? (
            <VStack space="xs">
              {chef.reply ? (
                <VStack space="xs" className="rounded-xl bg-secondary p-4">
                  <Text bold>{strings.chefTitle}</Text>
                  {chef.reply.picks.map((pick) => (
                    <Text key={pick.recipeId}>
                      <Text bold>{titles.get(pick.recipeId) ?? ''}</Text>
                      {`: ${pick.tip}`}
                    </Text>
                  ))}
                  <Button variant="outline" size="sm" className="min-h-11" onPress={chef.reset}>
                    <ButtonText>{strings.chefClose}</ButtonText>
                  </Button>
                </VStack>
              ) : (
                <>
                  <Button
                    variant="outline"
                    className="min-h-11"
                    isDisabled={chef.pending}
                    onPress={askChef}
                  >
                    <ButtonText>{chef.pending ? strings.chefAsking : strings.chefAsk}</ButtonText>
                  </Button>
                  <Text size="sm" className="text-muted-foreground">
                    {strings.chefHint}
                  </Text>
                </>
              )}
              {chef.error ? (
                <Text className="text-destructive">{es.chef.errors[chef.error]}</Text>
              ) : null}
            </VStack>
          ) : null}
          {shown.items.map((match) => {
            const row = recipes[match.id];
            return (
              <Link
                key={match.id}
                href={{ pathname: '/recipes/[id]', params: { id: match.id } }}
                asChild
              >
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={strings.openRecipe(match.title)}
                  className="min-h-14 flex-row items-center gap-3 rounded-xl bg-card p-2"
                >
                  <RecipeThumbnail recipeId={match.id} photoUri={row?.photoUri ?? ''} />
                  <VStack className="flex-1">
                    <Text bold>{match.title}</Text>
                    <Text size="sm" className="text-muted-foreground">
                      {match.missing.length === 0
                        ? strings.haveAll
                        : strings.missing(match.missing.join(', '))}
                    </Text>
                  </VStack>
                </Pressable>
              </Link>
            );
          })}
          <Pager page={shown.page} pageCount={shown.pageCount} onChange={changePage} />
        </VStack>
      )}
      <VStack space="xs">
        <Text bold>{strings.staplesTitle}</Text>
        <Text size="sm" className="text-muted-foreground">
          {strings.staplesHint}
        </Text>
        <HStack space="sm" className="items-center">
          <Input className="min-h-12 flex-1 rounded-[10px] bg-secondary px-4">
            <InputField
              value={typedStaple}
              onChangeText={setTypedStaple}
              onSubmitEditing={() => addStaples(typedStaple)}
              placeholder={strings.staplesPlaceholder}
              aria-label={strings.staplesLabel}
              autoCorrect={false}
              returnKeyType="done"
              blurOnSubmit={false}
            />
          </Input>
          <Button
            variant="outline"
            className="min-h-12"
            isDisabled={typedStaple.trim() === ''}
            onPress={() => addStaples(typedStaple)}
          >
            <ButtonText>{strings.add}</ButtonText>
          </Button>
        </HStack>
        {staples.length > 0 ? (
          <View className="flex-row flex-wrap gap-2 pt-1">
            {staples.map((name) => (
              <Button
                key={name}
                size="sm"
                variant="outline"
                className="min-h-11"
                accessibilityLabel={strings.removeStapleLabel(name)}
                onPress={() => setStaples(staples.filter((item) => item !== name))}
              >
                <ButtonText>{`${name} ✕`}</ButtonText>
              </Button>
            ))}
          </View>
        ) : null}
      </VStack>
    </ScrollView>
  );
}
