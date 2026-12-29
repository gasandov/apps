import { useState } from 'react';

import { CardButton } from '@/components/card-button';
import { Announcer } from '@/components/sync/announcer';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useMissingPhotos } from '@/hooks/use-shown-photo';
import { es } from '@/i18n/es';

type MissingPhotosProps = Readonly<{
  /** What the person is about to do, which says what they would lose. */
  before: keyof typeof es.missingPhotos.loss;
}>;

/**
 * Inside a dialog, before something after which the full photos that this device lacks can't be
 * downloaded, or would be left out. It offers to bring them, and the dialog's own button goes on without
 * them. Closing the dialog stops it. Draws nothing if none is missing.
 */
export function MissingPhotos({ before }: MissingPhotosProps) {
  const [isAsked, setIsAsked] = useState(false);
  const { count, state } = useMissingPhotos(isAsked);
  const strings = es.missingPhotos;
  if (count === 0) {
    return isAsked ? (
      <>
        <Announcer text={strings.done} />
        <Text bold>{strings.done}</Text>
      </>
    ) : null;
  }
  const isComing = state === 'coming';
  return (
    <VStack space="sm" className="rounded-lg border border-highlight p-3">
      <Announcer text={state === 'stuck' ? strings.stuck : ''} />
      <Text bold>{isComing ? strings.coming(count) : strings.title(count)}</Text>
      <Text>{strings.loss[before]}</Text>
      {state === 'stuck' ? <Text>{strings.stuck}</Text> : null}
      {isAsked || state === 'stuck' ? null : (
        <HStack>
          <CardButton label={strings.download} onPress={() => setIsAsked(true)} />
        </HStack>
      )}
    </VStack>
  );
}
