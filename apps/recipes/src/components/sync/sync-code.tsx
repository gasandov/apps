import { setStringAsync } from 'expo-clipboard';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';

/** The code in groups, which can be selected, and a button that copies it. */
export function SyncCode({ code }: Readonly<{ code: string }>) {
  const strings = es.sync;
  const [result, setResult] = useState<'copied' | 'failed'>();

  async function copy() {
    // Browsers may refuse it, or not have it at all outside https.
    const isCopied = await setStringAsync(code).catch(() => false);
    setResult(isCopied ? 'copied' : 'failed');
  }

  return (
    <VStack space="sm">
      <View
        role="group"
        aria-label={strings.codeLabel}
        className="rounded-lg border border-border bg-card p-3"
      >
        {/* The dashes are where the line may break. Read letter by letter on phones. */}
        <Text
          selectable
          size="lg"
          bold
          className="text-center tracking-wider"
          accessibilityLabel={[...code].join(' ')}
        >
          {code}
        </Text>
      </View>
      <Button variant="outline" className="min-h-12" onPress={() => void copy()}>
        <Icon
          name={result === 'copied' ? 'circle-check' : 'copy'}
          size={16}
          colorClassName="accent-foreground"
        />
        <ButtonText className="shrink text-center">{strings.copy}</ButtonText>
      </Button>
      <Text size="sm" className="text-center" aria-live="polite">
        {result === undefined ? '' : result === 'copied' ? strings.copied : strings.copyFailed}
      </Text>
    </VStack>
  );
}
