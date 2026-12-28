import { useFocusEffect } from 'expo-router';
import { type RefObject, useCallback, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, type HostInstance, Platform } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Announcer, useSpokenText } from '@/components/sync/announcer';
import { useSyncNotices } from '@/components/sync/app-sync';
import { CreateSpaceDialog } from '@/components/sync/create-space-dialog';
import { DisconnectDialog } from '@/components/sync/disconnect-dialog';
import { JoinSpaceDialog } from '@/components/sync/join-space-dialog';
import { SyncCode } from '@/components/sync/sync-code';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useMembership } from '@/hooks/use-membership';
import { useSpaceRequest } from '@/hooks/use-space-request';
import { es } from '@/i18n/es';
import { focusOn } from '@/lib/focus-on';
import { appMembership } from '@/lib/sync/app-membership';
import { type SyncView, viewOfSync, whyCannotStart } from '@/lib/sync/sync-view';
import { useStorageStatus } from '@/store/store-provider';
import { isOnline, watchIsOnline } from '@/sync/online';
import { useSync } from '@/sync/sync-provider';

const LOOKS: Readonly<
  Record<SyncView['look'], Readonly<{ icon: IconName; colorClassName: string }>>
> = {
  good: { icon: 'circle-check', colorClassName: 'accent-primary' },
  working: { icon: 'arrows-rotate', colorClassName: 'accent-muted-foreground' },
  paused: { icon: 'pause', colorClassName: 'accent-muted-foreground' },
  warning: { icon: 'triangle-exclamation', colorClassName: 'accent-highlight' },
};

type CardButtonProps = Readonly<{
  label: string;
  onPress: () => void;
  isMain?: boolean;
  isExpanded?: boolean;
}>;

function CardButton({ label, onPress, isMain = false, isExpanded }: CardButtonProps) {
  return (
    <Button
      variant={isMain ? 'default' : 'outline'}
      className="min-h-12 shrink"
      aria-expanded={isExpanded}
      onPress={onPress}
    >
      {/* Shrinks, so that large text wraps instead of leaving the card. */}
      <ButtonText className="shrink text-center">{label}</ButtonText>
    </Button>
  );
}

/** How sync is going: always in words and with an icon, never only a color. */
function StatusRow({ look, title, detail, extra }: Omit<SyncView, 'canRetry' | 'announcement'>) {
  const { icon, colorClassName } = LOOKS[look];
  return (
    <HStack space="md" className="items-start">
      <Icon name={icon} size={20} colorClassName={colorClassName} className="mt-0.5" />
      <VStack className="flex-1">
        <Text bold>{title}</Text>
        {detail === undefined ? null : <Text size="sm">{detail}</Text>}
        {extra === undefined ? null : (
          <Text size="sm" className="text-muted-foreground">
            {extra}
          </Text>
        )}
      </VStack>
    </HStack>
  );
}

/** Shows or hides the code, hidden at first: whoever sees it can change the recipes. */
function CodeSection({ code }: Readonly<{ code: string | undefined }>) {
  const [isShown, setIsShown] = useState(false);
  const strings = es.sync;
  useFocusEffect(
    useCallback(() => {
      const hide = () => setIsShown(false);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state !== 'active') hide();
      });
      return () => {
        subscription.remove();
        hide(); // Another screen is in view.
      };
    }, []),
  );
  if (code === undefined) {
    return <Text className="text-muted-foreground">{strings.codeMayBeOld}</Text>;
  }
  return (
    <>
      <HStack>
        <CardButton
          label={isShown ? strings.hideCode : strings.showCode}
          isExpanded={isShown}
          onPress={() => setIsShown(!isShown)}
        />
      </HStack>
      {isShown ? (
        <>
          <SyncCode code={code} />
          <Text size="sm">{strings.anyoneWithCode}</Text>
          <Text size="sm">{strings.keepCode}</Text>
        </>
      ) : null}
    </>
  );
}

type OpenDialog = 'create' | 'join' | 'disconnect';

type SyncCardProps = Readonly<{
  /** Its title, which gets the focus when the card is opened or a button of it goes away. */
  heading: RefObject<HostInstance | null>;
}>;

/** The Ajustes card that connects this device to the others, says how it goes, and disconnects it. */
export function SyncCard({ heading }: SyncCardProps) {
  const strings = es.sync;
  const membership = useMembership();
  const { state, retry } = useSync();
  const storageStatus = useStorageStatus();
  const { tooLarge } = useSyncNotices();
  const [dialog, setDialog] = useState<OpenDialog>();
  /** Another number is another dialog, with nothing typed. */
  const [joinings, setJoinings] = useState(0);
  const [hasLeft, setHasLeft] = useState(false);
  const [hasRetriedReading, setHasRetriedReading] = useState(false);
  /** The status whose buttons opened the dialog. */
  const openedFrom = useRef<typeof membership.status>(undefined);
  const creation = useSpaceRequest();
  const joining = useSpaceRequest();

  const isWeb = Platform.OS === 'web';
  const isMember = membership.status === 'member';
  const isRevoked = isMember && state.status === 'stopped' && state.reason === 'revoked';
  const goodCode = isMember && !isRevoked && !membership.codeMayBeOld ? membership.code : undefined;
  const view = viewOfSync(state, {
    storageStatus,
    isOnline: useSyncExternalStore(watchIsOnline, isOnline, isOnline),
    isWeb,
    tooLarge,
  });
  const cannotStart = whyCannotStart(storageStatus, isWeb);
  /** The browser blocks everything, so there may never have been anything to read. */
  const isBlocked = membership.status === 'unreadable' && storageStatus === 'refused';
  const { unreadable } = strings;
  const unreadableMessage = hasRetriedReading ? unreadable.stillUnreadable : unreadable.message;

  function textToRead(): string | undefined {
    switch (membership.status) {
      case 'member':
        return view.announcement;
      case 'unreadable':
        return isBlocked ? cannotStart : `${unreadable.title}. ${unreadableMessage}`;
      case 'none':
        return hasLeft ? strings.left : '';
    }
  }
  const [spoken, setSpoken] = useSpokenText(textToRead());

  const { status } = membership;
  /** The dialog gives the focus back to the button that opened it, unless that one is gone. */
  function onDialogClosed() {
    if (dialog === undefined && openedFrom.current !== status) {
      focusOn(heading.current);
    }
  }

  function open(next: OpenDialog) {
    openedFrom.current = status;
    setHasLeft(false);
    if (next === 'create') {
      creation.reset();
    } else if (next === 'join') {
      joining.reset();
      setJoinings((count) => count + 1);
    }
    setDialog(next);
  }
  const close = () => setDialog(undefined);

  return (
    <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
      <Heading ref={heading} size="lg" className="web:outline-none" tabIndex={-1}>
        {strings.section}
      </Heading>
      <Announcer text={spoken} />
      {membership.status === 'none' ? (
        <>
          {hasLeft ? <Text bold>{strings.left}</Text> : null}
          <Text>{strings.intro}</Text>
          <Text className="text-muted-foreground">{strings.staysHere}</Text>
          {cannotStart === undefined ? (
            <HStack space="md" className="flex-wrap">
              <CardButton isMain label={strings.create} onPress={() => open('create')} />
              <CardButton label={strings.join} onPress={() => open('join')} />
            </HStack>
          ) : (
            <Text bold>{cannotStart}</Text>
          )}
        </>
      ) : null}
      {isBlocked ? <Text>{cannotStart}</Text> : null}
      {membership.status === 'unreadable' && !isBlocked ? (
        <>
          <StatusRow look="warning" title={unreadable.title} detail={unreadableMessage} />
          <HStack space="md" className="flex-wrap">
            <CardButton
              isMain
              label={strings.retry}
              onPress={() => {
                setHasRetriedReading(true);
                appMembership.refresh();
                if (appMembership.getState().status !== 'unreadable') {
                  focusOn(heading.current); // This button is gone.
                }
              }}
            />
            <CardButton label={unreadable.forget} onPress={() => open('disconnect')} />
          </HStack>
        </>
      ) : null}
      {isMember ? (
        <>
          <StatusRow look={view.look} title={view.title} detail={view.detail} extra={view.extra} />
          {view.canRetry ? (
            <HStack>
              <CardButton
                isMain
                label={strings.retry}
                onPress={() => {
                  setSpoken(strings.status.connecting.title);
                  retry();
                  focusOn(heading.current); // This button goes while it connects.
                }}
              />
            </HStack>
          ) : null}
          {isRevoked ? null : <CodeSection code={goodCode} />}
          <Text className="text-muted-foreground">{strings.staysHere}</Text>
          <HStack>
            <CardButton
              label={isRevoked ? strings.leaveToJoin : strings.disconnect}
              onPress={() => open('disconnect')}
            />
          </HStack>
        </>
      ) : null}
      <CreateSpaceDialog
        visible={dialog === 'create'}
        request={creation.request}
        onCreate={() => void creation.start(appMembership.createSpace, () => setDialog('create'))}
        onClose={close}
        onClosed={onDialogClosed}
      />
      <JoinSpaceDialog
        key={joinings}
        visible={dialog === 'join'}
        request={joining.request}
        onJoin={(typedCode) =>
          void joining.start(
            (signal) => appMembership.joinSpace(typedCode, signal),
            (isSaved) => setDialog(isSaved ? undefined : 'join'),
          )
        }
        onClose={() => {
          joining.cancel();
          close();
        }}
        onClosed={onDialogClosed}
      />
      <DisconnectDialog
        visible={dialog === 'disconnect'}
        leaving={{
          reason: isRevoked
            ? 'revoked'
            : membership.status === 'unreadable'
              ? 'unreadable'
              : 'member',
          code: goodCode,
        }}
        onLeft={() => {
          setHasLeft(true);
          setHasRetriedReading(false);
          close();
        }}
        onClose={close}
        onClosed={onDialogClosed}
      />
    </VStack>
  );
}
