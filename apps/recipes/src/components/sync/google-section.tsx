import { CardButton } from '@/components/card-button';
import { GoogleButton } from '@/components/sync/google-button';
import { HStack } from '@/components/ui/hstack';
import { Text } from '@/components/ui/text';
import { es } from '@/i18n/es';
import type { MembershipState } from '@/lib/sync/membership';

type Member = Extract<MembershipState, { status: 'member' }>;

type GoogleSectionProps = Readonly<{
  membership: Pick<Member, 'google' | 'spaceMovedAt'>;
  /** Whether this app can sign in now. */
  isOffered: boolean;
  onSignIn: () => void;
  onUnlink: () => void;
}>;

/** The Google account of the space that this device is in, once the server has said if there is one. */
export function GoogleSection({
  membership: { google, spaceMovedAt },
  isOffered,
  onSignIn,
  onUnlink,
}: GoogleSectionProps) {
  const { google: texts, spaceMoved } = es.sync;
  const hasMoved = spaceMovedAt !== undefined;
  return (
    <>
      {hasMoved ? (
        <Text bold>{isOffered ? spaceMoved.withGoogle : spaceMoved.withCode}</Text>
      ) : null}
      {isOffered && google !== undefined ? (
        <>
          {hasMoved ? null : <Text>{texts[google]}</Text>}
          <HStack space="md" className="flex-wrap">
            {google === 'this_device' ? null : <GoogleButton onPress={onSignIn} />}
            {google === 'none' ? null : <CardButton label={texts.unlink} onPress={onUnlink} />}
          </HStack>
        </>
      ) : null}
    </>
  );
}
