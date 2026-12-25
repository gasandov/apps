import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { ImportStep } from '@/components/recipes/add/import-step';
import { EMPTY_IMPORT } from '@/lib/import/import-content';

/** «Importar receta» as a page. */
export default function ImportRecipeScreen() {
  const router = useRouter();
  const [content, setContent] = useState(EMPTY_IMPORT);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center pb-6 pt-4`}
      keyboardShouldPersistTaps="handled"
    >
      <ImportStep
        content={content}
        onContentChange={setContent}
        onDraft={() => router.replace('/recipes/new')}
        onWriteByHand={(url) => router.replace({ pathname: '/recipes/new', params: { url } })}
      />
    </ScrollView>
  );
}
