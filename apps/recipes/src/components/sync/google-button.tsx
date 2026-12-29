import { Image, type ImageSourcePropType, View } from 'react-native';

import googleDark from '@/assets/images/google-dark.png';
import googleLight from '@/assets/images/google-light.png';
import { Button, ButtonText } from '@/components/ui/button';
import { es } from '@/i18n/es';

type LogoProps = Readonly<{
  source: ImageSourcePropType;
  className: string;
}>;

/**
 * The «G» of Google's own icon button, a file that must not change: 20 points in the middle of a tile of
 * 40, whose border is left out because the button has its own.
 */
function Logo({ source, className }: LogoProps) {
  return (
    <View aria-hidden className={`size-5 overflow-hidden ${className}`}>
      <Image alt="" source={source} className="-ml-2.5 -mt-2.5 size-10" />
    </View>
  );
}

type GoogleButtonProps = Readonly<{
  /** Instead of the label while the page is being left. Presses do nothing then. */
  busyLabel?: string;
  onPress: () => void;
}>;

/**
 * «Continuar con Google», as Google asks for it (decision 0024): its logo and colors, always with the
 * text. The only button with colors that aren't the app's.
 */
export function GoogleButton({ busyLabel, onPress }: GoogleButtonProps) {
  const isBusy = busyLabel !== undefined;
  return (
    <Button
      className={`min-h-12 shrink border border-google-border bg-google data-[active=true]:bg-google data-[hover=true]:bg-google ${isBusy ? 'opacity-40' : ''}`}
      // Not really disabled while busy: it would lose the focus.
      aria-disabled={isBusy}
      aria-busy={isBusy}
      onPress={isBusy ? undefined : onPress}
    >
      <Logo source={googleLight} className="dark:hidden" />
      <Logo source={googleDark} className="hidden dark:flex" />
      <ButtonText className="shrink text-center font-sans-medium text-google-foreground">
        {busyLabel ?? es.sync.continueWithGoogle}
      </ButtonText>
    </Button>
  );
}
