import { usePathname } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { useMembership } from '@/hooks/use-membership';
import { useSpaceUse } from '@/hooks/use-space-use';
import { es } from '@/i18n/es';
import { askToKeepData } from '@/lib/device-space';
import { isSpaceLow } from '@/lib/space-use';
import { useRowIds, useValue } from '@/store/hooks';
import { countOwnRecipes, storageNotice, type StorageNotice } from '@/store/storage-notices';
import { useAppStore, useDeviceStorage, useStorageStatus } from '@/store/store-provider';

/** Shortest time «Guardando…» shows: a save can take a millisecond, too quick to see. */
const MIN_RETRY_MS = 500;

const FRAME_CLASS = `w-full self-center gap-3 py-3 md:flex-row md:items-center ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`;

/**
 * Says that changes aren't being saved on this device, that space is running
 * out, or, once, where recipes are stored; draws nothing the rest of the time.
 * It takes its own space above the tab bar, so it never covers a button, and
 * the tab bar below it keeps clear of the screen's bottom edge.
 */
export function StorageBanner() {
  const status = useStorageStatus();
  const spaceUse = useSpaceUse();
  // Until the app opens again: the risk goes on, but one reminder per visit is enough.
  const [lowSpaceDismissed, setLowSpaceDismissed] = useState(false);
  // The storage card in Ajustes already says it.
  const inSettings = usePathname() === '/settings';
  const ownRecipes = countOwnRecipes(useRowIds('recipes'));
  const firstRecipesDismissed = useValue('storageNoticeDismissed');
  const notice = storageNotice({
    status,
    warnLowSpace:
      spaceUse !== undefined && isSpaceLow(spaceUse) && !lowSpaceDismissed && !inSettings,
    ownRecipes,
    firstRecipesDismissed,
  });
  if (notice === undefined) {
    return null;
  }
  return (
    <BannerFrame>
      <BannerContent notice={notice} onDismissLowSpace={() => setLowSpaceDismissed(true)} />
    </BannerFrame>
  );
}

/** The strip above the tab bar where a notice and its button go. */
export function BannerFrame({ children }: Readonly<{ children: ReactNode }>) {
  const keyboardShown = useKeyboardShown();
  // While typing, the space goes to the form, as in the tab bar. Hidden and not
  // removed, so closing the keyboard doesn't announce the same notice again.
  return (
    <View className={keyboardShown ? 'hidden' : 'border-t border-highlight bg-card'}>
      <View className={FRAME_CLASS}>{children}</View>
    </View>
  );
}

type BannerContentProps = Readonly<{ notice: StorageNotice; onDismissLowSpace: () => void }>;

function BannerContent({ notice, onDismissLowSpace }: BannerContentProps) {
  switch (notice) {
    case 'saveFailed':
      return <SaveFailedNotice />;
    case 'lowSpace':
      return (
        <>
          <Notice {...es.deviceStorage.lowSpace} role="status" />
          <DismissButton onPress={onDismissLowSpace} />
        </>
      );
    case 'firstRecipes':
      return <FirstRecipesNotice />;
    default:
      return <Notice {...es.storage[notice]} />;
  }
}

/** Shows once per device, when there are a few recipes to lose. */
function FirstRecipesNotice() {
  const store = useAppStore();
  const { firstRecipes } = es.deviceStorage;
  const texts = useMembership().status === 'member' ? firstRecipes.synced : firstRecipes;

  function dismiss() {
    store.setValue('storageNoticeDismissed', true);
    // Here because the notice has just explained why the browser may ask.
    void askToKeepData();
  }

  return (
    <>
      <Notice
        {...(Platform.OS === 'web' ? texts.browser : texts.phone)}
        icon="circle-info"
        role="status"
      />
      <DismissButton onPress={dismiss} />
    </>
  );
}

export function DismissButton({ onPress }: Readonly<{ onPress: () => void }>) {
  return (
    <Button variant="outline" className="min-h-12 self-end md:self-auto" onPress={onPress}>
      <ButtonText>{es.deviceStorage.dismiss}</ButtonText>
    </Button>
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

type NoticeProps = Readonly<{
  title: string;
  message: string;
  icon?: IconName;
  /** Alerts interrupt screen readers; a status waits its turn. */
  role?: 'alert' | 'status';
}>;

/** The text of the banner, read aloud by screen readers when it appears. */
export function Notice({
  title,
  message,
  icon = 'triangle-exclamation',
  role = 'alert',
}: NoticeProps) {
  useEffect(() => {
    // On web, the alert below does this. iOS has no live regions, and Android's
    // only react to a change of text, not to the same text again.
    if (Platform.OS !== 'web') {
      AccessibilityInfo.announceForAccessibility(`${title}. ${message}`);
    }
  }, [title, message]);
  return (
    <HStack space="md" className="items-center md:flex-1" role={role}>
      <Icon name={icon} size={20} colorClassName="accent-highlight" />
      <View className="flex-1">
        <Text bold>{title}</Text>
        <Text size="sm">{message}</Text>
      </View>
    </HStack>
  );
}
