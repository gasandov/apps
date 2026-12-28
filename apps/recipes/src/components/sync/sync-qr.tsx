import { type ComponentType, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { loadQrDrawing } from '@/components/sync/load-qr-drawing';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { WEB_APP_ORIGIN } from '@/lib/chef/config';
import { syncLinkOf } from '@/lib/sync/sync-link';

type Loaded = Readonly<{ Drawing: ComponentType<Readonly<{ text: string }>> }>;

/** The QR of a link that opens the web version with the code filled in. Show it only with the code. */
export function SyncQr({ code }: Readonly<{ code: string }>) {
  const strings = es.sync.qr;
  const [loaded, setLoaded] = useState<Loaded | 'failed'>();
  useEffect(() => {
    let isShown = true;
    const show = (next: Loaded | 'failed') => {
      if (isShown) setLoaded(next);
    };
    loadQrDrawing().then(
      (Drawing) => show({ Drawing }),
      () => show('failed'), // Without a network, for example.
    );
    return () => {
      isShown = false;
    };
  }, []);

  if (loaded === 'failed') {
    return (
      <Text size="sm" className="text-muted-foreground">
        {strings.notLoaded}
      </Text>
    );
  }
  // On web, the same version of the app that is showing it, also in a test one.
  const origin = Platform.OS === 'web' ? window.location.origin : WEB_APP_ORIGIN;
  return (
    <VStack space="sm">
      {/* The same light background in both themes, or cameras fail. Its label never says the link. */}
      <View
        role="img"
        aria-label={strings.label}
        className="aspect-square w-full max-w-64 self-center rounded-lg bg-qr"
      >
        {loaded === undefined ? null : <loaded.Drawing text={syncLinkOf(code, origin)} />}
      </View>
      {loaded === undefined ? null : <Text size="sm">{strings.hint}</Text>}
    </VStack>
  );
}
