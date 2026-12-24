import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Icon } from '@/components/icon';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { es } from '@/i18n/es';
import { useDeviceStorage, useStorageStatus } from '@/store/store-provider';

/** Shortest time «Guardando…» shows: a save can take a millisecond, too quick to see. */
const MIN_RETRY_MS = 500;

const FRAME_CLASS = `w-full self-center gap-3 py-3 md:flex-row md:items-center ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`;

/**
 * Says that changes aren't being saved on this device; draws nothing while they
 * are. It takes its own space above the tab bar, so it never covers a button,
 * and the tab bar below it keeps clear of the screen's bottom edge.
 */
export function StorageBanner() {
  const status = useStorageStatus();
  const keyboardShown = useKeyboardShown();
  if (status === 'ok') {
    return null;
  }
  // While typing, the space goes to the form, as in the tab bar. Hidden and not
  // removed, so closing the keyboard doesn't announce the same notice again.
  return (
    <View className={keyboardShown ? 'hidden' : 'border-t border-highlight bg-card'}>
      <View className={FRAME_CLASS}>
        {status === 'saveFailed' ? <SaveFailedNotice /> : <Notice {...es.storage.memoryOnly} />}
      </View>
    </View>
  );
}

function SaveFailedNotice() {
  const { save } = useDeviceStorage();
  const [retrying, setRetrying] = useState(false);
  const [failedRetries, setFailedRetries] = useState(0);
  const texts = es.storage.saveFailed;

  async function retry() {
    setRetrying(true);
    // A save that works closes the banner at once, without this wait.
    const [saved] = await Promise.all([
      save(),
      new Promise<void>((resolve) => setTimeout(resolve, MIN_RETRY_MS)),
    ]);
    setRetrying(false);
    if (!saved) {
      setFailedRetries((count) => count + 1);
    }
  }

  return (
    <>
      <Notice
        // A new one for each failed retry, so the same text is read aloud again.
        key={failedRetries}
        title={texts.title}
        message={failedRetries > 0 ? texts.retryFailed : texts.message}
      />
      <Button
        variant="outline"
        className="min-h-12 self-end md:self-auto"
        isDisabled={retrying}
        onPress={() => void retry()}
      >
        <ButtonText>{retrying ? texts.retrying : texts.retry}</ButtonText>
      </Button>
    </>
  );
}

/** The text of the banner, read aloud by screen readers when it appears. */
function Notice({ title, message }: Readonly<{ title: string; message: string }>) {
  useEffect(() => {
    // On web, the alert below does this. iOS has no live regions, and Android's
    // only react to a change of text, not to the same text again.
    if (Platform.OS !== 'web') {
      AccessibilityInfo.announceForAccessibility(`${title}. ${message}`);
    }
  }, [title, message]);
  return (
    <HStack space="md" className="items-center md:flex-1" role="alert">
      <Icon name="triangle-exclamation" size={20} colorClassName="accent-highlight" />
      <View className="flex-1">
        <Text bold>{title}</Text>
        <Text size="sm">{message}</Text>
      </View>
    </HStack>
  );
}
