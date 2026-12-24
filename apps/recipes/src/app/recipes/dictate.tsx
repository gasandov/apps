import { useRouter } from 'expo-router';
import { ScrollView } from 'react-native';

import { Icon } from '@/components/icon';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { RecordingReviewDialog } from '@/components/recipes/recording-review-dialog';
import { Button, ButtonSpinner, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useVoiceDictation } from '@/hooks/use-voice-dictation';
import { es } from '@/i18n/es';

/** «Dictar receta»: the user says the recipe aloud and gets a draft to review. */
export default function DictateRecipeScreen() {
  const router = useRouter();
  const { phase, seconds, liveText, recordingUri, error, start, stop, submit, discard } =
    useVoiceDictation();
  const strings = es.dictate;
  const recording = phase === 'recording';
  const working = phase === 'working';
  const denied = error === 'permission-denied';

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-5 pb-6 pt-4`}
    >
      <Text className="text-muted-foreground">{strings.intro}</Text>

      {denied ? (
        <VStack space="sm" role="alert">
          <Text className="font-semibold">{strings.deniedTitle}</Text>
          <Text className="text-muted-foreground">{strings.deniedBody}</Text>
        </VStack>
      ) : null}

      <VStack space="md" className="items-center py-4">
        <Button
          className="h-24 w-24 rounded-full"
          variant={recording ? 'destructive' : 'default'}
          isDisabled={working}
          aria-label={recording ? strings.stop : strings.start}
          onPress={recording ? stop : start}
        >
          {working ? (
            <ButtonSpinner />
          ) : (
            <Icon
              name={recording ? 'stop' : 'microphone'}
              size={32}
              colorClassName={
                recording ? 'accent-destructive-foreground' : 'accent-primary-foreground'
              }
            />
          )}
        </Button>
        <Text className="font-semibold">
          {working ? strings.working : recording ? strings.stopHint : strings.start}
        </Text>
        {recording ? <Text className="text-2xl">{strings.timer(seconds)}</Text> : null}
        <Text className="text-sm text-muted-foreground">{strings.limit}</Text>
      </VStack>

      {recording && liveText !== '' ? (
        <Text aria-label={strings.liveLabel} aria-live="polite">
          {liveText}
        </Text>
      ) : null}

      {error && !denied ? (
        <Text className="text-destructive" role="alert">
          {strings.errors[error]}
        </Text>
      ) : null}

      {error ? (
        <Button variant="outline" onPress={() => router.replace('/recipes/new')}>
          <ButtonText>{strings.typeIt}</ButtonText>
        </Button>
      ) : null}

      {phase === 'review' && recordingUri !== null ? (
        <RecordingReviewDialog
          uri={recordingUri}
          seconds={seconds}
          onSubmit={() => submit(() => router.replace('/recipes/new'))}
          onDelete={discard}
        />
      ) : null}
    </ScrollView>
  );
}
