import { useIsFocused, useLocalSearchParams, usePathname, useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { Platform } from 'react-native';

import {
  BannerFrame,
  DismissButton,
  Notice,
  StorageNoticeContent,
  useStorageNotice,
} from '@/components/storage-banner';
import { useSyncNotices } from '@/components/sync/app-sync';
import { LostRecipesNotice } from '@/components/sync/lost-recipes-notice';
import { Button, ButtonText } from '@/components/ui/button';
import { HStack } from '@/components/ui/hstack';
import { useMembership } from '@/hooks/use-membership';
import { useIsPhotoSpaceFull } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';
import { SYNC_SECTION } from '@/lib/sync/sync-link';
import { type SyncProblem, textOfProblem } from '@/lib/sync/sync-problem';
import { useValue } from '@/store/hooks';
import { firstNotice } from '@/store/storage-notices';
import { useAppStore } from '@/store/store-provider';

/** The one notice of the app, above the tab bar, or nothing (see `firstNotice`). */
export function NoticeBar() {
  const storage = useStorageNotice();
  const { problem, lost } = useSyncNotices();
  const fullSpaceId = useFullSpaceId();
  // The sync card in Ajustes already says it.
  const inSettings = usePathname() === '/settings';
  /** The last problem that was read aloud. It is the same object while it goes on. */
  const [readProblem, setReadProblem] = useState<SyncProblem>();
  const first = firstNotice({
    storage: storage?.notice,
    hasSyncProblem: problem !== undefined && !inSettings,
    hasLostRecipes: lost.recipes.length > 0,
    hasPhotosFull: fullSpaceId !== undefined,
  });
  switch (first) {
    case 'storage':
      return storage === undefined ? null : <StorageNoticeContent {...storage} />;
    case 'syncProblem':
      return problem === undefined ? null : (
        <SyncProblemNotice
          key={problem.key}
          problem={problem}
          wasRead={problem === readProblem}
          onRead={setReadProblem}
        />
      );
    case 'lostRecipes':
      return <LostRecipesNotice />;
    case 'photosFull':
      return fullSpaceId === undefined ? null : <PhotosFullNotice spaceId={fullSpaceId} />;
    case undefined:
      return null;
  }
}

/** The space of this device, if no more photos fit in the cloud and the person hasn't read it. */
function useFullSpaceId(): string | undefined {
  const membership = useMembership();
  const isFull = useIsPhotoSpaceFull();
  const dismissed = useValue('photosFullDismissed');
  return isFull && membership.status === 'member' && membership.id !== dismissed
    ? membership.id
    : undefined;
}

/** Says once for each space that the new photos stay on this device. */
function PhotosFullNotice({ spaceId }: Readonly<{ spaceId: string }>) {
  const store = useAppStore();
  return (
    <BannerFrame
      actions={
        <DismissButton onPress={() => void store.setValue('photosFullDismissed', spaceId)} />
      }
    >
      <Notice {...es.sync.photosFull} icon="circle-info" role="status" />
    </BannerFrame>
  );
}

type SyncProblemNoticeProps = Readonly<{
  problem: SyncProblem;
  wasRead: boolean;
  onRead: (problem: SyncProblem) => void;
}>;

/** Says why sync needs the person, who can fix it from Ajustes. */
function SyncProblemNotice({ problem, wasRead, onRead }: SyncProblemNoticeProps) {
  const router = useRouter();
  const { dismissProblem } = useSyncNotices();
  // Only what was true when it appeared: changing it at once could silence the first reading.
  const [isQuiet] = useState(wasRead);
  useEffect(() => onRead(problem), [problem, onRead]);

  // It stays until Ajustes is open (see `useSyncSection`): a form with changes may stop it.
  const openSettings = () =>
    router.dismissTo({ pathname: '/settings', params: { section: SYNC_SECTION } });

  return (
    <BannerFrame
      actions={
        // Wraps, so that large text doesn't leave the screen.
        <HStack space="sm" className="flex-wrap justify-end">
          <Button variant="outline" className="min-h-12" onPress={openSettings}>
            <ButtonText className="shrink text-center">{es.sync.notices.open}</ButtonText>
          </Button>
          <DismissButton onPress={dismissProblem} />
        </HStack>
      }
    >
      <Notice {...textOfProblem(problem, Platform.OS === 'web')} role="status" isQuiet={isQuiet} />
    </BannerFrame>
  );
}

/**
 * For Ajustes: calls `goToCard` once each time that a notice opened it, when the sync card is drawn.
 * The person has read the notice then, and it would be a nuisance on the way back.
 */
export function useSyncSection(isDrawn: boolean, goToCard: () => void) {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const router = useRouter();
  const { dismissProblem } = useSyncNotices();
  const isAsked = useIsFocused() && isDrawn && section === SYNC_SECTION;
  const arrive = useEffectEvent(() => {
    goToCard();
    dismissProblem();
    router.setParams({ section: undefined });
  });
  useEffect(() => {
    if (isAsked) {
      arrive();
    }
  }, [isAsked]);
}
