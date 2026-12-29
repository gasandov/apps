import { cleanPostUrl } from '@apps/shared';
import { launchImageLibraryAsync } from 'expo-image-picker';
import {
  type Dispatch,
  type SetStateAction,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { Platform } from 'react-native';

import { FieldButton } from '@/components/fields/field-button';
import { TextField } from '@/components/fields/text-field';
import { Button, ButtonSpinner, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useRecipeImport } from '@/hooks/use-recipe-import';
import { es } from '@/i18n/es';
import type { AddRecipeState } from '@/lib/add-recipe/close-action';
import { importState } from '@/lib/add-recipe/step-state';
import {
  importRequest,
  withSource,
  type ImportContent,
  type ImportSource,
} from '@/lib/import/import-content';
import { createLock } from '@/lib/lock';

const SOURCES: readonly ImportSource[] = ['link', 'text', 'image', 'video'];

type ImportStepProps = Readonly<{
  /** Kept by the caller, so it can outlive this component. Starts as `EMPTY_IMPORT`. */
  content: ImportContent;
  onContentChange: Dispatch<SetStateAction<ImportContent>>;
  /** The draft waits in `import-handoff`: open "Nueva receta". */
  onDraft: () => void;
  /** After an import that can't work, the user prefers to type the recipe. `url` may be empty. */
  onWriteByHand: (url: string) => void;
  /** Reports the state on mounting and on each change, to know what closing would lose. */
  onStateChange: (state: AddRecipeState) => void;
}>;

/**
 * A pasted link plus text, a screenshot or a saved video, turned into a draft. Unmounting it
 * cancels an import not sent yet and drops a late draft, so mount it only while it is shown.
 */
export function ImportStep({
  content,
  onContentChange,
  onDraft,
  onWriteByHand,
  onStateChange,
}: ImportStepProps) {
  const { pending, error, start, reset } = useRecipeImport();
  const [pickFailed, setPickFailed] = useState(false);
  const [picker] = useState(createLock);
  const picking = useSyncExternalStore(picker.watch, picker.isTaken, picker.isTaken);
  // Held by the last pick: only its file counts, and only for the source it was picked for.
  const [lastPick] = useState(createLock);
  const busy = pending || picking;
  const { source, url, text, file } = content;
  const request = importRequest(content);
  const strings = es.importRecipe;
  const state = importState(pending);

  // Before the screen can answer another tap, so closing never goes by an old state.
  useLayoutEffect(() => onStateChange(state), [state, onStateChange]);

  function choose(next: ImportSource) {
    lastPick.free();
    onContentChange((current) => withSource(current, next));
    setPickFailed(false);
    reset();
  }

  async function pick(kind: 'image' | 'video') {
    if (picker.isTaken()) return;
    setPickFailed(false);
    reset();
    // iPhones can't close the dialog under the picker, so nothing starts while it is open. Browsers
    // open theirs outside the page, and don't always say when it is cancelled.
    if (Platform.OS !== 'web') picker.take();
    lastPick.free();
    const endPick = lastPick.take();
    const setFile = (next: ImportContent['file']) =>
      onContentChange((current) => ({ ...current, file: next }));
    // A browser may take long to read the new file, and the one before must not be sent meanwhile.
    setFile(null);
    try {
      const result = await launchImageLibraryAsync({
        mediaTypes: kind === 'image' ? 'images' : 'videos',
      });
      if (!endPick?.()) return;
      const asset = result.canceled ? undefined : result.assets[0];
      setFile(
        asset
          ? { uri: asset.uri, name: asset.fileName ?? kind, mimeType: asset.mimeType ?? '' }
          : file,
      );
    } catch {
      if (!endPick?.()) return;
      setFile(file);
      setPickFailed(true);
    } finally {
      picker.free();
    }
  }

  return (
    <VStack className="gap-5">
      <Text className="text-muted-foreground">
        {source === 'link' ? strings.linkHint : strings.intro}
      </Text>

      <VStack space="sm">
        <Text className="font-semibold">
          {source === 'link' ? strings.linkRequiredLabel : strings.linkLabel}
        </Text>
        <TextField
          value={url}
          onChangeText={(value) => onContentChange((current) => ({ ...current, url: value }))}
          placeholder={strings.linkPlaceholder}
          aria-label={strings.linkLabel}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
        />
      </VStack>

      <HStack space="sm" className="flex-wrap">
        {SOURCES.map((option) => (
          <FieldButton
            key={option}
            variant={option === source ? 'default' : 'outline'}
            className="grow"
            isDisabled={busy}
            onPress={() => choose(option)}
          >
            <ButtonText>{strings.sources[option]}</ButtonText>
          </FieldButton>
        ))}
      </HStack>

      {source === 'image' || source === 'video' ? (
        <VStack space="sm">
          <FieldButton variant="outline" isDisabled={busy} onPress={() => void pick(source)}>
            <ButtonText>{file ? strings.pickChange : strings.pick[source]}</ButtonText>
          </FieldButton>
          <Text className="text-sm text-muted-foreground">
            {file ? strings.picked(file.name) : strings.limits[source]}
          </Text>
        </VStack>
      ) : null}

      {source === 'text' || source === 'video' ? (
        <TextField
          value={text}
          onChangeText={(value) => onContentChange((current) => ({ ...current, text: value }))}
          placeholder={source === 'text' ? strings.textPlaceholder : strings.captionPlaceholder}
          aria-label={source === 'text' ? strings.textLabel : strings.captionLabel}
          multiline
        />
      ) : null}

      {error || pickFailed ? (
        <Text className="text-destructive" role="alert">
          {error ? strings.errors[error] : strings.pickFailed}
        </Text>
      ) : null}

      {error === 'nothing_found' || error === 'paused' ? (
        <Button variant="outline" onPress={() => onWriteByHand(cleanPostUrl(url) ?? '')}>
          <ButtonText>{strings.manualEntry}</ButtonText>
        </Button>
      ) : null}

      <FieldButton
        isDisabled={busy || !request}
        onPress={() => {
          if (request) start(request, onDraft);
        }}
      >
        {pending ? <ButtonSpinner /> : null}
        <ButtonText>
          {pending ? (source === 'link' ? strings.linkWorking : strings.working) : strings.submit}
        </ButtonText>
      </FieldButton>
    </VStack>
  );
}
