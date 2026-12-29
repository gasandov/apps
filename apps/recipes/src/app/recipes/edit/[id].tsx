import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { RecipeForm } from '@/components/recipes/recipe-form';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { usePhotoSource } from '@/hooks/use-photo-source';
import { useRemovePhoto } from '@/hooks/use-remove-photo';
import { es } from '@/i18n/es';
import { updateRecipeAndPhoto } from '@/lib/photo-cleanup';
import { photoToKeep } from '@/lib/photo-files';
import { draftFromRecipe, keepSavedFields } from '@/lib/recipe-draft';
import { newId } from '@/lib/uuid';
import { hasRecipe } from '@/store/recently-deleted';
import { addRecipe, defaultDeps, getRecipe, isPhotoUsed } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

export default function EditRecipeScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const store = useAppStore();
  const router = useRouter();
  const removePhotoOnceSaved = useRemovePhoto();
  const goBack = useGoBack();
  // Read once: the form edits a copy, so changes from elsewhere don't overwrite typing.
  const [saved] = useState(() => getRecipe(store, id));
  // Known from the start, so that trying again after an error can't save it twice.
  const [newRecipeId] = useState(newId);
  // Held from the start: if another tab deletes the photo, this copy is all that is left.
  const shownPhoto = usePhotoSource(saved?.photoUri ?? '');

  if (saved === undefined) {
    return (
      <VStack
        className={`mx-auto w-full flex-1 bg-background pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
      >
        <Text>{es.recipeDetail.notFound}</Text>
      </VStack>
    );
  }
  // The title comes from the root layout's options for this route.
  return (
    <RecipeForm
      initialDraft={draftFromRecipe(saved)}
      onCancel={goBack}
      onSave={(input) => {
        updateRecipeAndPhoto(store, saved.id, keepSavedFields(input, saved), removePhotoOnceSaved);
        return goBack;
      }}
      editing={{
        isDeleted: () => !hasRecipe(store, saved.id),
        photoToKeep: (uri) =>
          uri === saved.photoUri
            ? photoToKeep(uri, { isUsed: isPhotoUsed(store, uri), shown: shownPhoto })
            : uri,
        onSaveAsNew: (input) => {
          addRecipe(store, keepSavedFields(input, saved), defaultDeps, newRecipeId);
          // Goes back over the deleted recipe's screen, not on top of it.
          return () => router.dismissTo({ pathname: '/recipes/[id]', params: { id: newRecipeId } });
        },
      }}
    />
  );
}
