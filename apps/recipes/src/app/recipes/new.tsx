import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, ButtonText } from '@/components/ui/button';
import { RecipeForm } from '@/components/recipes/recipe-form';
import { useGoBack } from '@/hooks/use-go-back';
import { es } from '@/i18n/es';
import { takeImportedDraft } from '@/lib/import/import-handoff';
import { manualEntryStart } from '@/lib/import/manual-entry';
import { addRecipe } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

export default function NewRecipeScreen() {
  const store = useAppStore();
  const router = useRouter();
  const goBack = useGoBack();
  const { url } = useLocalSearchParams<{ url?: string }>();
  const [imported] = useState(takeImportedDraft);
  // An import that found nothing sends the user here with the post link, to type the recipe.
  const [manual] = useState(() => manualEntryStart(url));
  const initialDraft = imported?.draft ?? manual.draft;

  // The title comes from the root layout's options for this route.
  return (
    <View className="flex-1 bg-background">
      {imported || url ? null : (
        <View className="w-full max-w-2xl flex-row gap-3 self-center px-4 pt-3">
          <Link href="/recipes/import" replace asChild>
            <Button variant="outline" className="flex-1">
              <ButtonText>{es.importRecipe.open}</ButtonText>
            </Button>
          </Link>
          <Link href="/recipes/dictate" replace asChild>
            <Button variant="outline" className="flex-1">
              <ButtonText>{es.dictate.open}</ButtonText>
            </Button>
          </Link>
        </View>
      )}
      <RecipeForm
        initialDraft={initialDraft}
        review={imported?.missing}
        onCancel={goBack}
        onSave={(input) => {
          const id = addRecipe(store, { ...input, sourceType: (imported ?? manual).sourceType });
          // Replace, so going back from the new recipe returns to the list, not the form.
          router.replace({ pathname: '/recipes/[id]', params: { id } });
        }}
      />
    </View>
  );
}
