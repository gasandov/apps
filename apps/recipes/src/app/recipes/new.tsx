import { Link, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, ButtonText } from '@/components/ui/button';
import { RecipeForm } from '@/components/recipes/recipe-form';
import { useGoBack } from '@/hooks/use-go-back';
import { es } from '@/i18n/es';
import { takeImportedDraft } from '@/lib/import/import-handoff';
import { emptyDraft } from '@/lib/recipe-draft';
import { addRecipe } from '@/store/recipes';
import { useAppStore } from '@/store/store-provider';

export default function NewRecipeScreen() {
  const store = useAppStore();
  const router = useRouter();
  const goBack = useGoBack();
  const [imported] = useState(takeImportedDraft);
  const initialDraft = imported?.draft ?? emptyDraft();

  // The title comes from the root layout's options for this route.
  return (
    <View className="flex-1 bg-background">
      {imported ? null : (
        <View className="w-full max-w-2xl self-center px-4 pt-3">
          <Link href="/recipes/import" replace asChild>
            <Button variant="outline">
              <ButtonText>{es.importRecipe.open}</ButtonText>
            </Button>
          </Link>
        </View>
      )}
      <RecipeForm
        initialDraft={initialDraft}
        review={imported?.missing}
        onCancel={goBack}
        onSave={(input) => {
          const id = addRecipe(store, { ...input, sourceType: imported?.sourceType });
          // Replace, so going back from the new recipe returns to the list, not the form.
          router.replace({ pathname: '/recipes/[id]', params: { id } });
        }}
      />
    </View>
  );
}
