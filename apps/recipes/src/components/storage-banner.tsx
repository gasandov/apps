import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Icon } from '@/components/icon';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { es } from '@/i18n/es';
import { useSaveNow, useStorageStatus } from '@/store/store-provider';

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
  const saveNow = useSaveNow();
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  const texts = es.storage.saveFailed;

  async function retry() {
    setRetrying(true);
    const saved = await saveNow();
    setRetrying(false);
    setRetryFailed(!saved);
  }

  return (
    <>
      <Notice title={texts.title} message={retryFailed ? texts.retryFailed : texts.message} />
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

/** The text of the banner, read aloud by screen readers when it appears or changes. */
function Notice({ title, message }: Readonly<{ title: string; message: string }>) {
  useEffect(() => {
    // iOS has no live regions, which announce it on Android and web.
    if (Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(`${title}. ${message}`);
    }
  }, [title, message]);
  return (
    // The live region is a View: React Native's Text ignores aria-live on Android.
    <HStack space="md" className="items-center md:flex-1" role="alert" aria-live="polite">
      <Icon name="triangle-exclamation" size={20} colorClassName="accent-highlight" />
      <View className="flex-1">
        <Text bold>{title}</Text>
        <Text size="sm">{message}</Text>
      </View>
    </HStack>
  );
}
