import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Modal, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

type RecordingReviewDialogProps = Readonly<{
  /** The recording to play. */
  uri: string;
  /** Its length, in whole seconds. */
  seconds: number;
  onSubmit: () => void;
  onDelete: () => void;
}>;

/** How close to the end counts as finished. */
const END_MARGIN_SECONDS = 0.1;

/**
 * Shown when a dictation ends: listen to it, then send or delete it. Only its
 * buttons close it, so a stray tap can't lose the recording.
 */
export function RecordingReviewDialog({
  uri,
  seconds,
  onSubmit,
  onDelete,
}: RecordingReviewDialogProps) {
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
    <Modal visible transparent animationType="fade" onRequestClose={() => undefined}>
      <View className="flex-1 items-center justify-center bg-black/50 p-6">
        <VStack
          space="md"
          className="w-full max-w-sm rounded-lg bg-background p-6"
          role="alertdialog"
          aria-modal
          aria-label={strings.title}
        >
          <Heading size="lg">{strings.title}</Heading>
          <Text>{strings.message}</Text>
          <HStack space="md" className="items-center">
            <Button
              variant="outline"
              className="h-14 w-14 rounded-full p-0"
              aria-label={playing ? strings.pause : strings.play}
              onPress={() => void togglePlayback()}
            >
              <Icon
                name={playing ? 'pause' : 'play'}
                size={20}
                colorClassName="accent-foreground"
              />
            </Button>
            <Text className="text-muted-foreground">
              {strings.length(es.dictate.timer(seconds))}
            </Text>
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
      </View>
    </Modal>
  );
}
