import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { RecipeForm } from '@/components/recipes/recipe-form';
import { useGoBack } from '@/hooks/use-go-back';
import { peekImportedDraft, takeImportedDraft } from '@/lib/import/import-handoff';
import { manualEntryStart } from '@/lib/import/manual-entry';
import { newId } from '@/lib/uuid';
import { addRecipe, defaultDeps } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

export default function NewRecipeScreen() {
  const store = useAppStore();
  const router = useRouter();
  const goBack = useGoBack();
  const { url } = useLocalSearchParams<{ url?: string }>();
  const [imported] = useState(peekImportedDraft);
  // Taken only once the form is on screen, so the next one doesn't start with it.
  useEffect(() => void takeImportedDraft(), []);
  // An import that found nothing sends the user here with the post link, to type the recipe.
  const [manual] = useState(() => manualEntryStart(url));
  // Known from the start, so that trying again after an error can't save it twice.
  const [id] = useState(newId);
  const initialDraft = imported?.draft ?? manual.draft;

  // The title comes from the root layout's options for this route.
  return (
    <View className="flex-1 bg-background">
      <RecipeForm
        initialDraft={initialDraft}
        review={imported?.missing}
        onCancel={goBack}
        onSave={(input) => {
          const { sourceType } = imported ?? manual;
          addRecipe(store, { ...input, sourceType }, defaultDeps, id);
          // Replace, so going back from the new recipe returns to the list, not the form.
          return () => router.replace({ pathname: '/recipes/[id]', params: { id } });
        }}
      />
    </View>
  );
}
