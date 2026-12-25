import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';

import { Icon } from '@/components/icon';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

type RecordingReviewProps = Readonly<{
  /** The recording to play. */
  uri: string;
  /** Its length, in whole seconds. */
  seconds: number;
  onSubmit: () => void;
  onDelete: () => void;
}>;

/** How close to the end counts as finished. */
const END_MARGIN_SECONDS = 0.1;

/** Shown when a dictation ends: listen to it, then send or delete it. The title is up to the caller. */
export function RecordingReview({ uri, seconds, onSubmit, onDelete }: RecordingReviewProps) {
  const player = useAudioPlayer(uri);
  const { playing } = useAudioPlayerStatus(player);
  const strings = es.dictate.review;

  async function togglePlayback() {
    if (playing) {
      player.pause();
      return;
    }
    // Phones stay at the end of a finished recording; browsers start over by themselves.
    if (player.duration > 0 && player.currentTime >= player.duration - END_MARGIN_SECONDS) {
      await player.seekTo(0);
    }
    player.play();
  }

  return (
    <VStack space="md">
      <Text>{strings.message}</Text>
      <HStack space="md" className="items-center">
        <Button
          variant="outline"
          className="h-14 w-14 rounded-full p-0"
          aria-label={playing ? strings.pause : strings.play}
          onPress={() => void togglePlayback()}
        >
          <Icon name={playing ? 'pause' : 'play'} size={20} colorClassName="accent-foreground" />
        </Button>
        <Text className="text-muted-foreground">{strings.length(es.dictate.timer(seconds))}</Text>
      </HStack>
      <HStack space="md" className="justify-end">
        <Button variant="outline" className="min-h-11" onPress={onDelete}>
          <ButtonText className="text-destructive">{strings.delete}</ButtonText>
        </Button>
        <Button className="min-h-11" onPress={onSubmit}>
          <ButtonText>{strings.submit}</ButtonText>
        </Button>
      </HStack>
    </VStack>
  );
}
