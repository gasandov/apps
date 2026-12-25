import { type ReactNode, useEffect } from 'react';

import { Icon } from '@/components/icon';
import { RecordingReview } from '@/components/recipes/add/recording-review';
import { Button, ButtonSpinner, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useVoiceDictation } from '@/hooks/use-voice-dictation';
import { es } from '@/i18n/es';
import type { AddRecipeState } from '@/lib/add-recipe/close-action';
import { dictationState } from '@/lib/add-recipe/step-state';

type DictateStepProps = Readonly<{
  /** The draft waits in `import-handoff`: open "Nueva receta". */
  onDraft: () => void;
  /** After an error, the user prefers to type the recipe. */
  onWriteByHand: () => void;
  /** Reports the state on mounting and on each change, to know what closing would lose. */
  onStateChange?: (state: AddRecipeState) => void;
  /** Draws the review over this content, e.g. in a dialog. Without it, the review takes its place. */
  renderReview?: (review: ReactNode) => ReactNode;
}>;

/**
 * The user says the recipe aloud and gets a draft to review. Unmounting it deletes the recording,
 * frees the microphone and drops a late draft, so mount it only while it is shown.
 */
export function DictateStep({
  onDraft,
  onWriteByHand,
  onStateChange,
  renderReview,
}: DictateStepProps) {
  const { phase, seconds, liveText, recordingUri, error, start, stop, submit, discard } =
    useVoiceDictation();
  const strings = es.dictate;
  const recording = phase === 'recording';
  const working = phase === 'working';
  const denied = error === 'permission-denied';
  const state = dictationState(phase);

  useEffect(() => onStateChange?.(state), [state, onStateChange]);

  const review =
    phase === 'review' && recordingUri !== null ? (
      <RecordingReview
        uri={recordingUri}
        seconds={seconds}
        onSubmit={() => submit(onDraft)}
        onDelete={discard}
      />
    ) : null;
  if (review && !renderReview) return review;

  return (
    <VStack className="gap-5">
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
        <Button variant="outline" onPress={onWriteByHand}>
          <ButtonText>{strings.typeIt}</ButtonText>
        </Button>
      ) : null}

      {review ? renderReview?.(review) : null}
    </VStack>
  );
}
