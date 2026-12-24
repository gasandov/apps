import { launchImageLibraryAsync } from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { cleanPostUrl } from '@apps/shared';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonSpinner, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Input, InputField } from '@/components/ui/input';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useRecipeImport, type ImportFile, type ImportRequest } from '@/hooks/use-recipe-import';
import { es } from '@/i18n/es';

type Source = ImportRequest['kind'];

const SOURCES: readonly Source[] = ['link', 'text', 'image', 'video'];

/** «Importar receta»: a pasted link plus text, a screenshot or a saved video, turned into a draft. */
export default function ImportRecipeScreen() {
  const router = useRouter();
  const { pending, error, start, reset } = useRecipeImport();
  const [source, setSource] = useState<Source>('link');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [file, setFile] = useState<ImportFile | null>(null);
  const [pickFailed, setPickFailed] = useState(false);
  const strings = es.importRecipe;

  function choose(next: Source) {
    setSource(next);
    setFile(null);
    setPickFailed(false);
    reset();
  }

  async function pick(kind: 'image' | 'video') {
    setPickFailed(false);
    reset();
    try {
      const result = await launchImageLibraryAsync({
        mediaTypes: kind === 'image' ? 'images' : 'videos',
      });
      const asset = result.canceled ? undefined : result.assets[0];
      if (asset) {
        setFile({
          uri: asset.uri,
          name: asset.fileName ?? kind,
          mimeType: asset.mimeType ?? '',
        });
      }
    } catch {
      setPickFailed(true);
    }
  }

  let ready = file !== null;
  if (source === 'link') ready = url.trim() !== '';
  else if (source === 'text') ready = text.trim() !== '';

  function submit() {
    let request: ImportRequest | undefined;
    if (source === 'link') request = { kind: 'link', url };
    else if (source === 'text') request = { kind: 'text', url, text };
    else if (file && source === 'image') request = { kind: 'image', url, file };
    else if (file) request = { kind: 'video', url, file, caption: text };
    if (request) start(request, () => router.replace('/recipes/new'));
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-5 pb-6 pt-4`}
      keyboardShouldPersistTaps="handled"
    >
      <Text className="text-muted-foreground">
        {source === 'link' ? strings.linkHint : strings.intro}
      </Text>

      <VStack space="sm">
        <Text className="font-semibold">
          {source === 'link' ? strings.linkRequiredLabel : strings.linkLabel}
        </Text>
        <Input className="min-h-12 rounded-[10px] bg-secondary px-4">
          <InputField
            value={url}
            onChangeText={setUrl}
            placeholder={strings.linkPlaceholder}
            aria-label={strings.linkLabel}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </Input>
      </VStack>

      <HStack space="sm">
        {SOURCES.map((option) => (
          <Button
            key={option}
            variant={option === source ? 'default' : 'outline'}
            className="flex-1"
            onPress={() => choose(option)}
          >
            <ButtonText>{strings.sources[option]}</ButtonText>
          </Button>
        ))}
      </HStack>

      {source === 'image' || source === 'video' ? (
        <VStack space="sm">
          <Button variant="outline" onPress={() => void pick(source)}>
            <ButtonText>{file ? strings.pickChange : strings.pick[source]}</ButtonText>
          </Button>
          <Text className="text-sm text-muted-foreground">
            {file ? strings.picked(file.name) : strings.limits[source]}
          </Text>
        </VStack>
      ) : null}

      {source === 'text' || source === 'video' ? (
        <Input className="min-h-32 rounded-[10px] bg-secondary px-4">
          <InputField
            value={text}
            onChangeText={setText}
            placeholder={source === 'text' ? strings.textPlaceholder : strings.captionPlaceholder}
            aria-label={source === 'text' ? strings.textLabel : strings.captionLabel}
            multiline
            textAlignVertical="top"
          />
        </Input>
      ) : null}

      {error || pickFailed ? (
        <Text className="text-destructive" role="alert">
          {error ? strings.errors[error] : strings.pickFailed}
        </Text>
      ) : null}

      {error === 'nothing_found' || error === 'paused' ? (
        <Button
          variant="outline"
          onPress={() =>
            router.replace({ pathname: '/recipes/new', params: { url: cleanPostUrl(url) ?? '' } })
          }
        >
          <ButtonText>{strings.manualEntry}</ButtonText>
        </Button>
      ) : null}

      <Button className="min-h-12" isDisabled={pending || !ready} onPress={submit}>
        {pending ? <ButtonSpinner /> : null}
        <ButtonText>
          {pending ? (source === 'link' ? strings.linkWorking : strings.working) : strings.submit}
        </ButtonText>
      </Button>
    </ScrollView>
  );
}
