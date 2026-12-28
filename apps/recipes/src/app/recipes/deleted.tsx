import { useEffect, useRef, useState } from 'react';
import { type HostInstance, ScrollView, View } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { DeletedRecipeRow } from '@/components/recipes/deleted-recipe-row';
import { useLostRecipes } from '@/components/sync/app-sync';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useMembership } from '@/hooks/use-membership';
import { forgetRecipeChat } from '@/hooks/use-recipe-chat';
import { useToday } from '@/hooks/use-today';
import { es } from '@/i18n/es';
import { focusOn } from '@/lib/focus-on';
import { quoteTitle } from '@/lib/sync/lost-recipes-text';
import { deleteByHand } from '@/store/delete-expired';
import { useDeletedRecipes } from '@/store/hooks';
import { type DeletedRecipe, recoverRecipe } from '@/store/recently-deleted';
import { useAppStore, useDeviceStorage } from '@/store/store-provider';

/** «Eliminadas recientemente»: the recipes that can still be recovered (decision 0031). */
export default function DeletedRecipesScreen() {
  const strings = es.deletedRecipes;
  const store = useAppStore();
  const storage = useDeviceStorage();
  const recipes = useDeletedRecipes();
  const today = useToday();
  const isSyncing = useMembership().status === 'member';
  const { forget } = useLostRecipes();
  /** The last recipe that the dialog asked about, which it still shows while it closes. */
  const [asked, setAsked] = useState<DeletedRecipe>();
  const [isAsking, setIsAsking] = useState(false);
  /** What was just done. A new object each time, so that the same text is read again. */
  const [done, setDone] = useState<Readonly<{ text: string }>>();
  const result = useRef<HostInstance>(null);

  // The row and its buttons are gone, so the focus goes to what happened, which reads it aloud.
  useEffect(() => {
    if (done !== undefined) {
      focusOn(result.current);
    }
  }, [done]);

  function recover({ id, title }: DeletedRecipe) {
    if (recoverRecipe(store, id)) {
      setDone({ text: strings.recovered(quoteTitle(title)) });
    }
  }

  async function confirmDeletion({ id, title }: DeletedRecipe) {
    setIsAsking(false);
    const outcome = await deleteByHand(store, storage, id);
    if (outcome === 'deleted') {
      forgetRecipeChat(id);
      forget(id);
    }
    const texts = {
      deleted: strings.deleted,
      recovered: strings.notDeleted,
      failed: strings.deleteFailed,
    };
    setDone({ text: texts[outcome](quoteTitle(title)) });
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full self-center gap-4 pb-14 pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
    >
      {done === undefined ? null : (
        <View
          ref={result}
          tabIndex={-1}
          accessible
          className="rounded-xl bg-muted p-4 web:outline-none"
        >
          <Text>{done.text}</Text>
        </View>
      )}
      {recipes.length === 0 ? (
        <Text className="text-muted-foreground">{strings.empty}</Text>
      ) : (
        <>
          <Text className="text-muted-foreground">{`${strings.intro} ${strings.space}`}</Text>
          <VStack space="md" role="list">
            {recipes.map((recipe) => (
              <DeletedRecipeRow
                key={recipe.id}
                recipe={recipe}
                today={today}
                onRecover={() => recover(recipe)}
                onDeleteForGood={() => {
                  // What was done before is no answer to this, nor a place for the focus.
                  setDone(undefined);
                  setAsked(recipe);
                  setIsAsking(true);
                }}
              />
            ))}
          </VStack>
        </>
      )}
      <ConfirmDialog
        visible={isAsking}
        title={strings.confirmTitle}
        message={[
          strings.confirmMessage(quoteTitle(asked?.title ?? '')),
          ...(isSyncing ? [strings.confirmSynced] : []),
        ].join(' ')}
        confirmLabel={strings.deleteForGood}
        cancelLabel={strings.cancel}
        destructive
        // The dialog gives the focus back to its button, which may be gone. After cancelling
        // there is no result, so the focus stays on the button.
        onClosed={() => focusOn(result.current)}
        onCancel={() => setIsAsking(false)}
        onConfirm={() => {
          if (isAsking && asked !== undefined) {
            void confirmDeletion(asked);
          }
        }}
      />
    </ScrollView>
  );
}
