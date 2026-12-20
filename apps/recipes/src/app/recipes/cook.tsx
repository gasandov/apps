import { Link } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { RecipeThumbnail } from '@/components/menu/recipe-thumbnail';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Input, InputField } from '@/components/ui/input';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { parseIngredientInput, rankRecipes, suggestIngredients } from '@/lib/cook-with';
import { useTable } from '@/store/hooks';
import { filterableRecipesFromTables } from '@/store/recipes';

/** «Cocinar con lo que tengo»: the user's ingredients, then saved recipes ranked by what is missing. */
export default function CookWithScreen() {
  const recipes = useTable('recipes');
  const recipeIngredients = useTable('recipeIngredients');
  const favorites = useTable('favorites');
  const [typed, setTyped] = useState('');
  const [available, setAvailable] = useState<string[]>([]);
  const strings = es.cookWith;

  const saved = useMemo(
    () => filterableRecipesFromTables({ recipes, recipeIngredients, favorites }),
    [recipes, recipeIngredients, favorites],
  );
  const matches = useMemo(() => rankRecipes(saved, available), [saved, available]);
  const suggestions = useMemo(
    () => suggestIngredients(saved, typed, available),
    [saved, typed, available],
  );

  function add(text: string) {
    const added = parseIngredientInput(text, available);
    if (added.length > 0) setAvailable([...available, ...added]);
    setTyped('');
  }

  if (saved.length === 0) {
    return (
      <View className="flex-1 bg-background p-6">
        <Text className="text-muted-foreground">{strings.noRecipes}</Text>
      </View>
    );
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName="w-full max-w-2xl self-center gap-5 p-6"
      keyboardShouldPersistTaps="handled"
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
                onPress={() => setAvailable(available.filter((item) => item !== name))}
              >
                <ButtonText>{`${name} ✕`}</ButtonText>
              </Button>
            ))}
          </View>
        </VStack>
      ) : null}
      {available.length === 0 ? (
        <Text className="text-muted-foreground">{strings.pickSome}</Text>
      ) : (
        <VStack space="sm">
          <Text bold>
            {matches.length === 0 ? strings.noMatches : strings.resultsCount(matches.length)}
          </Text>
          {matches.map((match) => {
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
        </VStack>
      )}
    </ScrollView>
  );
}
