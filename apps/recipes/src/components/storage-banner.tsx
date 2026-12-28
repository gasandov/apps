import { usePathname } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, ScrollView, useWindowDimensions, View } from 'react-native';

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
import { useRecipes, useValue } from '@/store/hooks';
import { countOwnRecipes, storageNotice, type StorageNotice } from '@/store/storage-notices';
import { useAppStore, useDeviceStorage, useStorageStatus } from '@/store/store-provider';

/** Shortest time «Guardando…» shows: a save can take a millisecond, too quick to see. */
const MIN_RETRY_MS = 500;

/** The most of the screen's height that a notice takes, unless its buttons alone need more. */
const MAX_SCREEN_SHARE = 0.5;
/** What is always left for its text, which scrolls. */
const MIN_TEXT_SHARE = 0.15;
/** The space around the text and the buttons. */
const FRAME_SPACE = 40;

const FRAME_CLASS = `w-full self-center gap-3 py-3 md:flex-row md:items-center ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`;

/**
 * Whether to say that changes aren't being saved on this device, that space is
 * running out, or, once, where recipes are stored.
 */
export function useStorageNotice(): BannerContentProps | undefined {
  const status = useStorageStatus();
  const spaceUse = useSpaceUse();
  // Until the app opens again: the risk goes on, but one reminder per visit is enough.
  const [lowSpaceDismissed, setLowSpaceDismissed] = useState(false);
  // The storage card in Ajustes already says it.
  const inSettings = usePathname() === '/settings';
  const ownRecipes = countOwnRecipes(Object.keys(useRecipes()));
  const firstRecipesDismissed = useValue('storageNoticeDismissed');
  const notice = storageNotice({
    status,
    warnLowSpace:
      spaceUse !== undefined && isSpaceLow(spaceUse) && !lowSpaceDismissed && !inSettings,
    ownRecipes,
    firstRecipesDismissed,
  });
  return notice && { notice, onDismissLowSpace: () => setLowSpaceDismissed(true) };
}

type BannerFrameProps = Readonly<{
  /** The text, which scrolls if it is large and the phone is small. */
  children: ReactNode;
  /** The buttons, which are always in view. */
  actions?: ReactNode;
}>;

/**
 * The strip above the tab bar where a notice and its buttons go. It takes its
 * own space, so it never covers a button, and the tab bar below it keeps clear
 * of the screen's bottom edge.
 */
export function BannerFrame({ children, actions }: BannerFrameProps) {
  const keyboardShown = useKeyboardShown();
  const { height } = useWindowDimensions();
  const [actionsHeight, setActionsHeight] = useState(0);
  const textHeight = height * MAX_SCREEN_SHARE - actionsHeight - FRAME_SPACE;
  // While typing, the space goes to the form, as in the tab bar. Hidden and not
  // removed, so closing the keyboard doesn't announce the same notice again.
  return (
    <View className={keyboardShown ? 'hidden' : 'border-t border-highlight bg-card'}>
      <View className={FRAME_CLASS}>
        <ScrollView
          className="md:flex-1"
          style={{ maxHeight: Math.max(textHeight, height * MIN_TEXT_SHARE) }}
          alwaysBounceVertical={false}
        >
          {children}
        </ScrollView>
        {actions === undefined ? null : (
          <View
            className="self-end md:self-auto"
            onLayout={({ nativeEvent }) => setActionsHeight(nativeEvent.layout.height)}
          >
            {actions}
          </View>
        )}
      </View>
    </View>
  );
}

type BannerContentProps = Readonly<{ notice: StorageNotice; onDismissLowSpace: () => void }>;

export function StorageNoticeContent({ notice, onDismissLowSpace }: BannerContentProps) {
  switch (notice) {
    case 'saveFailed':
      return <SaveFailedNotice />;
    case 'lowSpace':
      return (
        <BannerFrame actions={<DismissButton onPress={onDismissLowSpace} />}>
          <Notice {...es.deviceStorage.lowSpace} role="status" />
        </BannerFrame>
      );
    case 'firstRecipes':
      return <FirstRecipesNotice />;
    default:
      return (
        <BannerFrame>
          <Notice {...es.storage[notice]} />
        </BannerFrame>
      );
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
    <BannerFrame actions={<DismissButton onPress={dismiss} />}>
      <Notice
        {...(Platform.OS === 'web' ? texts.browser : texts.phone)}
        icon="circle-info"
        role="status"
      />
    </BannerFrame>
  );
}

export function DismissButton({ onPress }: Readonly<{ onPress: () => void }>) {
  return (
    <Button variant="outline" className="min-h-12" onPress={onPress}>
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
    <BannerFrame
      actions={
        <Button
          variant="outline"
          className="min-h-12"
          isDisabled={retrying}
          onPress={() => void retry()}
        >
          <ButtonText>{retrying ? texts.retrying : texts.retry}</ButtonText>
        </Button>
      }
    >
      <Notice
        // A new one for each failed retry, so the same text is read aloud again.
        key={failedRetries}
        title={texts.title}
        message={failedRetries > 0 ? texts.retryFailed : texts.message}
      />
    </BannerFrame>
  );
}

type NoticeProps = Readonly<{
  title: string;
  message: string;
  icon?: IconName;
  /** Alerts interrupt screen readers; a status waits its turn. */
  role?: 'alert' | 'status';
  /** It was already read aloud, and only shows again. */
  isQuiet?: boolean;
}>;

/** The text of the banner, read aloud by screen readers when it appears. */
export function Notice({
  title,
  message,
  icon = 'triangle-exclamation',
  role = 'alert',
  isQuiet = false,
}: NoticeProps) {
  useEffect(() => {
    // On web, the alert below does this. iOS has no live regions, and Android's
    // only react to a change of text, not to the same text again.
    if (Platform.OS !== 'web' && !isQuiet) {
      AccessibilityInfo.announceForAccessibility(`${title}. ${message}`);
    }
  }, [title, message, isQuiet]);
  return (
    <HStack space="md" className="items-center" role={isQuiet ? undefined : role}>
      <Icon name={icon} size={20} colorClassName="accent-highlight" />
      <View className="flex-1">
        <Text bold>{title}</Text>
        <Text size="sm">{message}</Text>
      </View>
    </HStack>
  );
}
