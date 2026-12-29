import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { RecipeForm } from '@/components/recipes/recipe-form';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { useMembership } from '@/hooks/use-membership';
import { usePhotoSource } from '@/hooks/use-photo-source';
import { useRemovePhoto } from '@/hooks/use-remove-photo';
import { useShownPhoto } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';
import { isCloudPhoto, updateRecipeAndPhoto } from '@/lib/photo-cleanup';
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
  // Read once too: it may be a photo of the cloud, which isn't in `photoUri`.
  const shownUri = useShownPhoto(id, saved?.photoUri ?? '');
  const [formUri] = useState(shownUri);
  // Held from the start: if another tab deletes the photo, this copy is all that is left.
  const shownPhoto = usePhotoSource(formUri);
  const membership = useMembership();
  const serverNow = () =>
    (membership.status === 'member' ? membership.access.serverNow?.() : undefined) ?? Date.now();

  /** The photo that `uri` is once saved, or a copy of what the form shows if that one can't stay. */
  function keptPhoto(uri: string): string {
    if (uri !== formUri) {
      return uri;
    }
    const isDeleted = !hasRecipe(store, id);
    // A photo of the cloud goes with its recipe, so a new recipe needs a photo of its own.
    const isUsed = isCloudPhoto(store, uri) ? !isDeleted : isPhotoUsed(store, uri);
    return photoToKeep(uri, { isUsed, shown: shownPhoto });
  }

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
      initialDraft={draftFromRecipe({ ...saved, photoUri: formUri })}
      onCancel={goBack}
      onSave={(input) => {
        updateRecipeAndPhoto(store, saved.id, keepSavedFields(input, saved), {
          removePhoto: removePhotoOnceSaved,
          shownPhoto: formUri,
          now: serverNow,
          spaceId: membership.status === 'member' ? membership.id : undefined,
        });
        return goBack;
      }}
      editing={{
        isDeleted: () => !hasRecipe(store, saved.id),
        photoToKeep: keptPhoto,
        onSaveAsNew: (input) => {
          addRecipe(store, keepSavedFields(input, saved), defaultDeps, newRecipeId);
          // Goes back over the deleted recipe's screen, not on top of it.
          return () => router.dismissTo({ pathname: '/recipes/[id]', params: { id: newRecipeId } });
        },
      }}
    />
  );
}
