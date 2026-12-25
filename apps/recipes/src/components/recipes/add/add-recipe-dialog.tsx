import { useRouter } from 'expo-router';
import { type Dispatch, useCallback, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { AppDialog } from '@/components/app-dialog';
import { TurnstileHost } from '@/components/chef/turnstile-host';
import { ConfirmActions } from '@/components/confirm-dialog';
import { Icon } from '@/components/icon';
import { AddRecipeChoices } from '@/components/recipes/add/add-recipe-choices';
import { DictateStep } from '@/components/recipes/add/dictate-step';
import { ImportStep } from '@/components/recipes/add/import-step';
import { Button } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import type { AddRecipeState } from '@/lib/add-recipe/close-action';
import {
  type AddRecipeDialogState,
  type AddRecipeEvent,
  leaveQuestion,
} from '@/lib/add-recipe/dialog-state';
import { EMPTY_IMPORT } from '@/lib/import/import-content';

type AddRecipeDialogProps = Readonly<{
  state: AddRecipeDialogState;
  dispatch: Dispatch<AddRecipeEvent>;
}>;

function titleOf({ step, activity }: AddRecipeDialogState): string {
  if (step === 'choose') return es.addRecipe.title;
  if (step === 'import') return es.importRecipe.title;
  return activity === 'reviewing' ? es.dictate.review.title : es.dictate.title;
}

/** «Nueva receta»: choose how to add a recipe, then import or dictate it here, or go to the form. */
export function AddRecipeDialog({ state, dispatch }: AddRecipeDialogProps) {
  const { visible, step, activity, asking } = state;
  const router = useRouter();
  // Kept here, so what the user entered comes back on reopening. Cleared once it gives a draft.
  const [importContent, setImportContent] = useState(EMPTY_IMPORT);
  const [bodyHeight, setBodyHeight] = useState(0);
  const strings = es.addRecipe;
  const question = strings.leave[leaveQuestion(activity)];

  const report = useCallback(
    (next: AddRecipeState) => dispatch({ type: 'report', activity: next }),
    [dispatch],
  );

  // The browser's back button changes the page behind, so the dialog must not just stay there.
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) return undefined;
    const onBack = () => dispatch({ type: 'leave', to: 'close', request: 'explicit' });
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [visible, dispatch]);

  function openForm(url = '') {
    dispatch({ type: 'finish' });
    // Push: the screen that opened the dialog stays underneath.
    router.push(url === '' ? '/recipes/new' : { pathname: '/recipes/new', params: { url } });
  }

  function stay() {
    dispatch({ type: 'stay' });
  }

  function renderStep() {
    switch (step) {
      case 'choose':
        return (
          <AddRecipeChoices
            onChoose={(choice) =>
              choice === 'write' ? openForm() : dispatch({ type: 'choose', step: choice })
            }
          />
        );
      case 'import':
        return (
          <ImportStep
            content={importContent}
            onContentChange={setImportContent}
            onDraft={() => {
              setImportContent(EMPTY_IMPORT);
              openForm();
            }}
            onWriteByHand={openForm}
            onStateChange={report}
          />
        );
      case 'dictate':
        return (
          <DictateStep
            onDraft={() => openForm()}
            onWriteByHand={() => openForm()}
            onStateChange={report}
          />
        );
    }
  }

  return (
    <AppDialog
      visible={visible}
      placement="bottom"
      title={asking ? question.title : titleOf(state)}
      role={asking ? 'alertdialog' : 'dialog'}
      step={asking ? 'asking' : activity === 'reviewing' ? activity : step}
      closeLabel={asking ? undefined : strings.close}
      onRequestClose={() =>
        asking ? stay() : dispatch({ type: 'leave', to: 'close', request: 'explicit' })
      }
      onBackdropPress={() =>
        asking ? stay() : dispatch({ type: 'leave', to: 'close', request: 'outside' })
      }
      headerStart={
        step === 'choose' || asking ? null : (
          <Button
            variant="ghost"
            size="icon"
            // Like the X on the other side.
            className="-ml-3 min-h-[48px] min-w-[48px]"
            aria-label={es.navigation.back}
            onPress={() => dispatch({ type: 'leave', to: 'back', request: 'explicit' })}
          >
            <Icon name="chevron-left" size={18} colorClassName="accent-foreground" />
          </Button>
        )
      }
      footer={
        asking ? (
          <ConfirmActions
            confirmLabel={question.confirm}
            cancelLabel={strings.stay}
            destructive
            onConfirm={() => dispatch({ type: 'confirm' })}
            onCancel={stay}
          />
        ) : null
      }
      overlay={<TurnstileHost topOnPhones />}
    >
      {/* Asked in this same card, not in a second dialog: iPhones can fail to close two at once. */}
      {asking ? <Text>{question.message}</Text> : null}
      {visible ? (
        // Only hidden while asking, so a recording or an import goes on.
        <View
          className={asking ? 'hidden' : ''}
          onLayout={({ nativeEvent }) => setBodyHeight(nativeEvent.layout.height)}
        >
          {renderStep()}
        </View>
      ) : asking ? null : (
        // Closing frees the microphone at once; the card keeps its size while it fades out.
        <View style={{ height: bodyHeight }} />
      )}
    </AppDialog>
  );
}
