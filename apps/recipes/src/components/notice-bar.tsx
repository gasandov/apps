import { usePathname, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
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
import { es } from '@/i18n/es';
import { type SyncProblem, textOfProblem } from '@/lib/sync/sync-problem';
import { firstNotice } from '@/store/storage-notices';

/** The part of Ajustes that a notice opens, in its address. */
export const SYNC_SECTION = 'sync';

/** The one notice of the app, above the tab bar, or nothing (see `firstNotice`). */
export function NoticeBar() {
  const storage = useStorageNotice();
  const { problem, lost } = useSyncNotices();
  // The sync card in Ajustes already says it.
  const inSettings = usePathname() === '/settings';
  /** The last problem that was read aloud. It is the same object while it goes on. */
  const [readProblem, setReadProblem] = useState<SyncProblem>();
  const first = firstNotice({
    storage: storage?.notice,
    hasSyncProblem: problem !== undefined && !inSettings,
    hasLostRecipes: lost.recipes.length > 0,
  });
  switch (first) {
    case 'storage':
      return storage === undefined ? null : (
        <BannerFrame>
          <StorageNoticeContent {...storage} />
        </BannerFrame>
      );
    case 'syncProblem':
      return problem === undefined ? null : (
        <BannerFrame>
          <SyncProblemNotice
            key={problem.key}
            problem={problem}
            wasRead={problem === readProblem}
            onRead={setReadProblem}
          />
        </BannerFrame>
      );
    case 'lostRecipes':
      return <LostRecipesNotice />;
    case undefined:
      return null;
  }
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

  function openSettings() {
    // They have read it, and the card says the rest. It would be a nuisance on the way back.
    dismissProblem();
    router.dismissTo({ pathname: '/settings', params: { section: SYNC_SECTION } });
  }

  return (
    <>
      <Notice {...textOfProblem(problem, Platform.OS === 'web')} role="status" isQuiet={isQuiet} />
      {/* Wraps, so that large text doesn't leave the screen. */}
      <HStack space="sm" className="flex-wrap justify-end">
        <Button variant="outline" className="min-h-12" onPress={openSettings}>
          <ButtonText className="shrink text-center">{es.sync.notices.open}</ButtonText>
        </Button>
        <DismissButton onPress={dismissProblem} />
      </HStack>
    </>
  );
}
