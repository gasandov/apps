import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { RecipeChatSheet } from '@/components/chef/recipe-chat-sheet';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Icon } from '@/components/icon';
import { HeaderIconButton } from '@/components/navigation/header-icon-button';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { FavoriteButton } from '@/components/recipes/favorite-button';
import { OpenRecipePhoto } from '@/components/recipes/open-recipe-photo';
import { PreviousPhotosLink } from '@/components/recipes/previous-photos-link';
import { ServingsStepper } from '@/components/recipes/servings-stepper';
import { useLostRecipes } from '@/components/sync/app-sync';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { es } from '@/i18n/es';
import { ingredientParts } from '@/lib/ingredient-text';
import { recipeTimeLabel } from '@/lib/recipe-details';
import { scaleIngredients } from '@/lib/scaling';
import { parseServingsParam } from '@/lib/servings';
import { isWebUrl } from '@/lib/web-url';
import { useRecipes, useTable } from '@/store/hooks';
import { hasRecipe, moveToRecentlyDeleted } from '@/store/recently-deleted';
import { recipeFromTables, type Recipe } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

export default function RecipeDetailScreen() {
  // `servings` is set when the recipe opens from a menu dish, to show it scaled for that dish.
  const params = useLocalSearchParams<{ id: string; servings?: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  // Reactive reads: the screen re-renders when these tables change.
  const recipes = useRecipes();
  const recipeIngredients = useTable('recipeIngredients');
  const recipeSteps = useTable('recipeSteps');
  const recipe = useMemo(
    () => recipeFromTables(id, { recipes, recipeIngredients, recipeSteps }),
    [id, recipes, recipeIngredients, recipeSteps],
  );

  if (recipe === undefined) {
    return (
      <VStack
        className={`mx-auto w-full flex-1 bg-background pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
      >
        <Stack.Screen options={{ title: '' }} />
        <Text>{es.recipeDetail.notFound}</Text>
      </VStack>
    );
  }
  const initialServings = parseServingsParam(params.servings, recipe.baseServings);
  // Keyed so the servings reset when another recipe opens or its base servings change.
  return (
    <RecipeDetail
      key={`${recipe.id}-${recipe.baseServings}-${initialServings}`}
      recipe={recipe}
      initialServings={initialServings}
    />
  );
}

function RecipeDetail({
  recipe,
  initialServings,
}: Readonly<{ recipe: Recipe; initialServings: number }>) {
  const [servings, setServings] = useState(initialServings);
  const ingredients = scaleIngredients(recipe.ingredients, recipe.baseServings, servings);
  const time = recipeTimeLabel(recipe);
  const tags = [recipe.cuisine, recipe.course].filter((tag) => tag !== '');
  const store = useAppStore();
  const { forget } = useLostRecipes();
  const goBack = useGoBack();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [askingChef, setAskingChef] = useState(false);
  const actions = es.recipeActions;

  return (
    <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-5 pb-14 pt-4">
      <Stack.Screen
        options={{
          title: recipe.title,
          headerTitle: '',
          headerRight: () => (
            <HStack space="sm" className="items-center">
              <Link href={{ pathname: '/recipes/edit/[id]', params: { id: recipe.id } }} asChild>
                <HeaderIconButton label={actions.editLabel(recipe.title)}>
                  <Icon name="pen-to-square" outline size={20} colorClassName="accent-foreground" />
                </HeaderIconButton>
              </Link>
              <HeaderIconButton label={es.chef.recipeChat.open} onPress={() => setAskingChef(true)}>
                <Icon name="kitchen-set" size={20} colorClassName="accent-foreground" />
              </HeaderIconButton>
              <FavoriteButton recipeId={recipe.id} />
              <HeaderIconButton
                label={actions.deleteLabel(recipe.title)}
                onPress={() => setConfirmingDelete(true)}
              >
                <Icon name="trash-can" outline size={20} colorClassName="accent-destructive" />
              </HeaderIconButton>
            </HStack>
          ),
        }}
      />
      <OpenRecipePhoto
        recipeId={recipe.id}
        title={recipe.title}
        photoUri={recipe.photoUri}
        className={`mx-auto w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
      />
      <PreviousPhotosLink
        recipeId={recipe.id}
        className={`mx-auto w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
      />
      <VStack space="lg" className={`mx-auto w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}>
        <VStack space="sm">
          <Heading size="2xl">{recipe.title}</Heading>
          {recipe.description === '' ? null : (
            <Text className="text-muted-foreground">{recipe.description}</Text>
          )}
          {isWebUrl(recipe.sourceUrl) ? (
            <VStack>
              <Text size="sm" bold>
                {es.recipeDetail.sourceUrl}
              </Text>
              {/* Not asChild, which drops `target`: the page opens beside the app on web. */}
              <Link
                href={recipe.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="py-2 font-body text-primary underline"
              >
                {recipe.sourceUrl}
              </Link>
            </VStack>
          ) : null}
          {tags.length === 0 && time === '' ? null : (
            <HStack space="sm" className="flex-wrap pt-1">
              {tags.map((tag) => (
                <View key={tag} className="rounded-lg bg-muted px-3 py-1.5">
                  <Text size="sm" bold>
                    {tag}
                  </Text>
                </View>
              ))}
              {time === '' ? null : (
                <HStack space="xs" className="items-center rounded-lg bg-muted px-3 py-1.5">
                  <Icon name="clock" outline size={14} colorClassName="accent-foreground" />
                  <Text size="sm" bold>
                    {time}
                  </Text>
                </HStack>
              )}
            </HStack>
          )}
        </VStack>

        <ServingsStepper servings={servings} onChange={setServings} />

        <VStack>
          <Heading size="xl" className="pb-1">
            {es.recipeDetail.ingredients}
          </Heading>
          {ingredients.map((line, index) => {
            const { amount, name } = ingredientParts(line);
            return (
              <HStack
                key={`${index}-${line.ingredientName}`}
                space="md"
                className="items-baseline border-b border-border py-2.5"
              >
                <Text bold className="w-28">
                  {amount}
                </Text>
                <Text className="flex-1">
                  {name}
                  {line.note === '' ? null : (
                    <Text className="text-muted-foreground">
                      {' '}
                      {es.recipeDetail.ingredientNote(line.note)}
                    </Text>
                  )}
                </Text>
              </HStack>
            );
          })}
        </VStack>

        <VStack space="md">
          <Heading size="xl">{es.recipeDetail.steps}</Heading>
          {recipe.steps.map((step, index) => (
            <HStack key={`${index}-${step}`} space="md" className="items-center">
              <View
                className="size-8 items-center justify-center rounded-full bg-accent"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Text size="sm" bold className="text-accent-foreground">
                  {index + 1}
                </Text>
              </View>
              <Text
                className="flex-1 leading-6"
                aria-label={`${es.recipeDetail.stepNumber(index + 1)}. ${step}`}
              >
                {step}
              </Text>
            </HStack>
          ))}
        </VStack>

        {recipe.notes === '' ? null : (
          <VStack space="sm" className="rounded-xl bg-muted p-4">
            <Heading size="lg">{es.recipeDetail.notes}</Heading>
            <Text className="leading-6">{recipe.notes}</Text>
          </VStack>
        )}
      </VStack>
      <RecipeChatSheet
        visible={askingChef}
        recipe={recipe}
        servings={servings}
        onClose={() => setAskingChef(false)}
      />
      <ConfirmDialog
        visible={confirmingDelete}
        title={actions.deleteTitle}
        message={actions.deleteMessage(recipe.title)}
        confirmLabel={actions.deleteConfirm}
        cancelLabel={actions.deleteCancel}
        destructive
        onCancel={() => setConfirmingDelete(false)}
        onConfirm={() => {
          if (!hasRecipe(store, recipe.id)) {
            return; // A second tap while the dialog closes.
          }
          setConfirmingDelete(false);
          // Leave first, so the screen doesn't flash "not found" for the deleted recipe.
          goBack();
          // Its photo, chat and place in the menus stay, in case it is recovered.
          moveToRecentlyDeleted(store, recipe.id);
          forget(recipe.id);
        }}
      />
    </ScrollView>
  );
}
