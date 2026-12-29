import { usePreventRemove } from 'expo-router';
import { startTransition, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, type ScrollViewInstance } from 'react-native';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { CollapsibleRow } from '@/components/recipes/collapsible-row';
import { FieldError, FormField } from '@/components/recipes/form-field';
import { FormLockContext } from '@/components/recipes/form-lock';
import { IngredientRow } from '@/components/recipes/ingredient-row';
import { PhotoPicker } from '@/components/recipes/photo-picker';
import { ServingsStepper } from '@/components/recipes/servings-stepper';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useFormRows } from '@/hooks/use-form-rows';
import { useRemovePhoto } from '@/hooks/use-remove-photo';
import { es } from '@/i18n/es';
import { createFormSaving } from '@/lib/form-saving';
import { removeAt, replaceAt } from '@/lib/list-edit';
import { createPhotoPicks } from '@/lib/photo-picks';
import { parseServingsParam } from '@/lib/servings';
import { keepPhoto, releasePickedPhoto, removePhoto } from '@/lib/photo-storage';
import {
  draftChanged,
  emptyIngredient,
  isBlankIngredient,
  parseDraft,
  type DraftErrors,
  type RecipeDraft,
} from '@/lib/recipe-draft';
import { fieldsToReview } from '@/lib/import/review';
import type { MissingField } from '@apps/shared';
import type { RecipeInput } from '@/store/recipes';

/**
 * Saves the recipe, or throws. Returns how to leave the form, which is called only then: until it
 * is saved, leaving still asks first. After an error it may be called again for the same recipe.
 */
type SaveRecipe = (input: RecipeInput) => () => void;

type RecipeFormProps = Readonly<{
  initialDraft: RecipeDraft;
  /** Set for an imported draft: what the import did not find. Shows the review banner. */
  review?: readonly MissingField[];
  onSave: SaveRecipe;
  onCancel: () => void;
  /** Set when editing a saved recipe, which another tab may change or delete meanwhile. */
  editing?: Readonly<{
    isDeleted: () => boolean;
    /** The photo to keep in place of `uri`, in case that one is gone. */
    photoToKeep: (uri: string) => string;
    onSaveAsNew: SaveRecipe;
  }>;
}>;

/**
 * How long a save waits for a photo just picked. A phone may have to download it first; a browser
 * only reads the file.
 */
const PHOTO_WAIT_MS = Platform.OS === 'web' ? 10_000 : 30_000;

const NO_ERRORS: DraftErrors = { fields: {}, ingredients: {} };

/**
 * The Nueva receta / Editar receta form. Errors appear after the first try
 * to save, then update as the user types.
 */
export function RecipeForm({ initialDraft, review, onSave, onCancel, editing }: RecipeFormProps) {
  const [draft, setDraft] = useState(initialDraft);
  const [triedToSave, setTriedToSave] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();
  // Found out when saving, and said. From then on it saves a new recipe, unless the original
  // is recovered meanwhile.
  const [deleted, setDeleted] = useState(false);
  const result = useMemo(() => parseDraft(draft), [draft]);
  const showErrors = triedToSave && !result.ok;
  const errors = showErrors ? result.errors : NO_ERRORS;
  // Filled rows start closed, so a long recipe is quick to scroll.
  const ingredientRows = useFormRows(
    initialDraft.ingredients.map((row) => !isBlankIngredient(row)),
  );
  const stepRows = useFormRows(initialDraft.steps.map((step) => step.trim() !== ''));
  const form = es.recipeForm;
  const saveLabel = deleted ? form.deleted.saveAsNew : form.save;
  const deletedMessage = deleted ? form.deleted.message : undefined;
  const toReview = review ? fieldsToReview(draft, initialDraft, review) : [];
  const flag = (...fields: MissingField[]) =>
    fields.some((field) => toReview.includes(field)) ? 'border-highlight' : 'border-border';
  const scrollView = useRef<ScrollViewInstance>(null);
  const removeUnusedPhoto = useRemovePhoto();

  function update(changes: Partial<RecipeDraft>) {
    setDraft((current) => ({ ...current, ...changes }));
  }

  // Started while the photo is kept and after the recipe is handed over, so a
  // double tap on Guardar can't save it twice. Closed when the form closes
  // (Cancelar, back), so a slow photo can't save the recipe after the user has left.
  const [formSaving] = useState(createFormSaving);
  const saving = useSyncExternalStore(formSaving.watch, formSaving.isSaving, formSaving.isSaving);
  useEffect(() => formSaving.open(), [formSaving]);
  const [photoPicks] = useState(createPhotoPicks);
  useEffect(() => () => photoPicks.drop(), [photoPicks]);
  useEffect(() => photoPicks.shown(draft.photoUri), [photoPicks, draft.photoUri]);
  // Once the form shows another photo, or closes.
  useEffect(() => () => releasePickedPhoto(draft.photoUri), [draft.photoUri]);

  // Leaving any other way than Guardar or Cancelar (the navigation bar, back)
  // asks first. An imported draft exists nowhere else, so it always counts.
  const [leaving, setLeaving] = useState(false);
  const [leave, setLeave] = useState<() => void>();
  const unsaved = review !== undefined || draftChanged(draft, initialDraft);
  const allowLeaving = usePreventRemove(unsaved && !leaving, ({ repeat }) =>
    setLeave(() => repeat),
  );

  async function pickPhoto(photo: Promise<string | undefined>) {
    const photoUri = await photoPicks.add(photo);
    if (photoUri !== undefined) {
      setSaveError(undefined);
      update({ photoUri });
    }
  }

  function stopGuarding() {
    setLeaving(true);
    allowLeaving();
  }

  async function save() {
    if (formSaving.isSaving()) {
      return;
    }
    setTriedToSave(true);
    setSaveError(undefined);
    if (!result.ok) {
      ingredientRows.open(Object.keys(result.errors.ingredients).map(Number));
      if (Object.keys(result.errors.fields).length > 0) {
        // Recipe field errors sit at the top of the form, out of view from the Save button.
        scrollView.current?.scrollTo({ y: 0, animated: true });
      }
      return;
    }
    if (!deleted && editing?.isDeleted()) {
      setDeleted(true);
      return;
    }
    formSaving.start();
    const awaited = await photoPicks.wait(PHOTO_WAIT_MS);
    if (formSaving.isClosed()) {
      return;
    }
    if (awaited.status !== 'ready') {
      // Said once: pressing it again saves without that photo.
      formSaving.stop();
      setSaveError(awaited.status === 'late' ? form.photoLate : form.photoFailed);
      return;
    }
    photoPicks.drop(); // A late one must not change what is being saved.
    const pickedUri = awaited.uri ?? result.input.photoUri ?? '';
    let photoUri: string;
    try {
      // A photo just picked is only in a temporary place until it is kept.
      photoUri = await keepPhoto(editing?.photoToKeep(pickedUri) ?? pickedUri);
    } catch {
      if (!formSaving.isClosed()) {
        formSaving.stop();
        setSaveError(form.photoSaveFailed);
      }
      return;
    }
    const isGone = editing?.isDeleted() === true;
    const deletedMeanwhile = !deleted && isGone;
    if (!formSaving.isClosed() && !deletedMeanwhile) {
      const saveRecipe = isGone && editing ? editing.onSaveAsNew : onSave;
      let leaveForm: () => void;
      try {
        leaveForm = saveRecipe({ ...result.input, photoUri });
      } catch (error) {
        console.error('The recipe could not be saved', error);
        if (photoUri !== pickedUri) {
          removeUnusedPhoto(photoUri); // The next try keeps the picked one again.
        }
        formSaving.stop();
        setSaveError(form.saveFailed);
        return;
      }
      stopGuarding();
      try {
        leaveForm();
      } catch (error) {
        console.error('The recipe was saved, but its form could not be left', error);
        formSaving.stop();
        // Ask again before leaving. In a render of its own, after the one of `stopGuarding`: in the
        // same one nothing would change, and `usePreventRemove` only turns on again on a change.
        startTransition(() => setLeaving(false));
      }
      return;
    }
    if (photoUri !== pickedUri) {
      removePhoto(photoUri); // Kept for a recipe that was never saved.
    }
    if (!formSaving.isClosed()) {
      formSaving.stop();
      setDeleted(true);
    }
  }

  function cancel() {
    formSaving.close();
    stopGuarding();
    onCancel();
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-background"
    >
      <ScrollView
        ref={scrollView}
        className="flex-1"
        contentContainerClassName={`mx-auto w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} gap-4 py-4`}
        keyboardShouldPersistTaps="handled"
      >
        {review ? (
          <VStack space="xs" className="rounded-xl border border-highlight bg-card p-4">
            <Heading size="lg">{es.importReview.title}</Heading>
            <Text size="sm">
              {toReview.length > 0
                ? es.importReview.missing(toReview.map((field) => es.importReview.fields[field]))
                : es.importReview.intro}
            </Text>
          </VStack>
        ) : null}

        <FormLockContext value={saving}>
          <PhotoPicker
            uri={draft.photoUri}
            onPick={(photo) => void pickPhoto(photo)}
            onRemove={() => {
              photoPicks.drop(); // Also one that has not come yet.
              setSaveError(undefined);
              update({ photoUri: '' });
            }}
          />

          <VStack
            space="md"
            className={`gap-4 rounded-xl border bg-card p-4 ${flag('title', 'servings')}`}
          >
            <Heading size="lg">{form.details}</Heading>
            <FormField
              label={form.title}
              value={draft.title}
              placeholder={form.titlePlaceholder}
              error={errors.fields.title}
              onChangeText={(title) => update({ title })}
            />
            <FormField
              label={form.description}
              value={draft.description}
              multiline
              onChangeText={(description) => update({ description })}
            />
            <FormField
              label={form.sourceUrl}
              value={draft.sourceUrl}
              keyboardType="url"
              error={errors.fields.sourceUrl}
              onChangeText={(sourceUrl) => update({ sourceUrl })}
            />
            <HStack space="md">
              <FormField
                className="flex-1"
                label={form.cuisine}
                value={draft.cuisine}
                placeholder={form.cuisinePlaceholder}
                onChangeText={(cuisine) => update({ cuisine })}
              />
              <FormField
                className="flex-1"
                label={form.course}
                value={draft.course}
                placeholder={form.coursePlaceholder}
                onChangeText={(course) => update({ course })}
              />
            </HStack>
            <VStack space="xs">
              <ServingsStepper
                label={form.baseServings}
                isDisabled={saving}
                servings={parseServingsParam(draft.baseServings, 4)}
                onChange={(servings) => update({ baseServings: String(servings) })}
              />
              <Text size="sm" className="text-muted-foreground">
                {form.baseServingsHint}
              </Text>
            </VStack>
            <HStack space="md">
              <FormField
                className="flex-1"
                label={form.prepMinutes}
                value={draft.prepMinutes}
                keyboardType="number-pad"
                error={errors.fields.prepMinutes}
                onChangeText={(prepMinutes) => update({ prepMinutes })}
              />
              <FormField
                className="flex-1"
                label={form.cookMinutes}
                value={draft.cookMinutes}
                keyboardType="number-pad"
                error={errors.fields.cookMinutes}
                onChangeText={(cookMinutes) => update({ cookMinutes })}
              />
            </HStack>
          </VStack>

          <VStack
            space="md"
            className={`gap-4 rounded-xl border bg-card p-4 ${flag('ingredients')}`}
          >
            <Heading size="lg">{form.ingredients}</Heading>
            {draft.ingredients.map((row, index) => (
              <IngredientRow
                key={ingredientRows.keys[index]}
                row={row}
                position={index + 1}
                error={errors.ingredients[index]}
                open={ingredientRows.isOpen(index)}
                onToggle={() => ingredientRows.toggle(index)}
                onChange={(next) =>
                  update({ ingredients: replaceAt(draft.ingredients, index, next) })
                }
                onRemove={() => {
                  ingredientRows.remove(index);
                  update({ ingredients: removeAt(draft.ingredients, index, emptyIngredient) });
                }}
              />
            ))}
            <Button
              variant="outline"
              className="min-h-11 self-end"
              isDisabled={saving}
              onPress={() => {
                ingredientRows.add();
                update({ ingredients: [...draft.ingredients, emptyIngredient] });
              }}
            >
              <ButtonText>{form.addIngredient}</ButtonText>
            </Button>
          </VStack>

          <VStack space="md" className={`gap-4 rounded-xl border bg-card p-4 ${flag('steps')}`}>
            <Heading size="lg">{form.steps}</Heading>
            {draft.steps.map((step, index) => (
              <CollapsibleRow
                key={stepRows.keys[index]}
                title={form.stepLabel(index + 1)}
                summary={step.trim()}
                open={stepRows.isOpen(index)}
                onToggle={() => stepRows.toggle(index)}
                removeLabel={form.removeStep(index + 1)}
                onRemove={() => {
                  stepRows.remove(index);
                  update({ steps: removeAt(draft.steps, index, '') });
                }}
              >
                <FormField
                  label={form.stepText}
                  accessibleLabel={form.stepTextOf(index + 1)}
                  value={step}
                  multiline
                  onChangeText={(text) => update({ steps: replaceAt(draft.steps, index, text) })}
                />
              </CollapsibleRow>
            ))}
            <Button
              variant="outline"
              className="min-h-11 self-end"
              isDisabled={saving}
              onPress={() => {
                stepRows.add();
                update({ steps: [...draft.steps, ''] });
              }}
            >
              <ButtonText>{form.addStep}</ButtonText>
            </Button>
          </VStack>

          <VStack space="md" className="gap-4 rounded-xl border border-border bg-card p-4">
            <FormField
              label={form.notes}
              value={draft.notes}
              multiline
              onChangeText={(notes) => update({ notes })}
            />
          </VStack>
        </FormLockContext>
      </ScrollView>
      {/* Fixed, so saving is always one tap away however long the recipe is. */}
      <VStack className="border-t border-border bg-card">
        <VStack
          space="sm"
          className={`w-full self-center py-3 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
        >
          <FieldError message={showErrors ? form.fixErrors : (saveError ?? deletedMessage)} />
          <HStack space="md">
            <Button variant="outline" className="min-h-12" isDisabled={saving} onPress={cancel}>
              <ButtonText>{review ? es.importReview.discard : form.cancel}</ButtonText>
            </Button>
            <Button className="min-h-12 flex-1" isDisabled={saving} onPress={() => void save()}>
              <ButtonText>{saving ? form.saving : saveLabel}</ButtonText>
            </Button>
          </HStack>
        </VStack>
      </VStack>
      <ConfirmDialog
        visible={leave !== undefined}
        title={form.leaveTitle}
        message={form.leaveMessage}
        confirmLabel={form.leaveConfirm}
        cancelLabel={form.leaveCancel}
        destructive
        onCancel={() => setLeave(undefined)}
        onConfirm={() => {
          setLeave(undefined);
          setLeaving(true);
          leave?.();
        }}
      />
    </KeyboardAvoidingView>
  );
}
