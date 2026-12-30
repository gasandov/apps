import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { PreviousPhotoRow } from '@/components/recipes/previous-photo-row';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useGoBack } from '@/hooks/use-go-back';
import { useMembership } from '@/hooks/use-membership';
import { usePreviousPhotos } from '@/hooks/use-shown-photo';
import { useToday } from '@/hooks/use-today';
import { es } from '@/i18n/es';
import { mayGetPhotos } from '@/lib/sync/sync-problem';
import { useRecipes } from '@/store/hooks';
import { recoverPhoto } from '@/store/recipe-photos';
import { useAppStore } from '@/store/store-provider';
import type { SyncAccess } from '@/sync/access';
import { useSync } from '@/sync/sync-provider';

/** The server's clock, or this device's until it is known. */
const nowOf = ({ serverNow }: SyncAccess): number => serverNow?.() ?? Date.now();

/** «Fotos anteriores»: those that a recipe had, which can be recovered for 30 days (decision 0034). */
export default function PreviousPhotosScreen() {
  const strings = es.previousPhotos;
  const params = useLocalSearchParams<{ id: string }>();
  const id = typeof params.id === 'string' ? params.id : '';
  const store = useAppStore();
  const recipe = useRecipes()[id];
  const today = useToday();
  const photos = usePreviousPhotos(id, today);
  const membership = useMembership();
  // A recovery made offline could arrive once the photo was deleted for good. In a space that is full it
  // goes with whoever leaves it.
  const isConnected = mayGetPhotos(useSync().state);
  const [isRecovered, setIsRecovered] = useState(false);
  const goBack = useGoBack({ pathname: '/recipes/[id]', params: { id } });

  function recover(photoId: string) {
    if (membership.status !== 'member') {
      return;
    }
    if (recoverPhoto(store, photoId, membership.id, nowOf(membership.access))) {
      setIsRecovered(true); // Another press meanwhile would leave the recipe too.
      goBack(); // The recipe shows it.
    }
  }

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerClassName={`w-full self-center gap-4 pb-14 pt-4 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
    >
      {recipe === undefined || photos.length === 0 ? (
        <Text className="text-muted-foreground">
          {recipe === undefined ? es.recipeDetail.notFound : strings.empty}
        </Text>
      ) : (
        <>
          <Text className="text-muted-foreground">{strings.intro}</Text>
          {isConnected ? null : <Text role="status">{strings.offline}</Text>}
          <VStack space="md" role="list">
            {photos.map((photo, index) => (
              <PreviousPhotoRow
                key={photo.id}
                photo={photo}
                position={index + 1}
                title={recipe.title}
                today={today}
                onRecover={isConnected && !isRecovered ? () => recover(photo.id) : undefined}
              />
            ))}
          </VStack>
        </>
      )}
    </ScrollView>
  );
}
