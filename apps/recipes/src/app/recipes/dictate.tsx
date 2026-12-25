import { useRouter } from 'expo-router';
import { ScrollView } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { DictateStep } from '@/components/recipes/add/dictate-step';
import { es } from '@/i18n/es';

/** «Dictar receta» as a page. */
export default function DictateRecipeScreen() {
  const router = useRouter();
  const openForm = () => router.replace('/recipes/new');

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center pb-6 pt-4`}
    >
      <DictateStep
        onDraft={openForm}
        onWriteByHand={openForm}
        renderReview={(review) => (
          // Only the review's own buttons close it, so a stray tap can't lose the recording.
          <AppDialog
            visible
            title={es.dictate.review.title}
            role="alertdialog"
            className="max-w-sm"
            onRequestClose={() => undefined}
          >
            {review}
          </AppDialog>
        )}
      />
    </ScrollView>
  );
}
