import { Keyboard, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { useTurnstileRequest } from '@/hooks/use-turnstile-request';
import { es } from '@/i18n/es';
import { WIDGET_BASE_URL, buildWidgetHtml, parseWidgetMessage } from '@/lib/chef/turnstile-widget';

/** Longest the invisible check may take before the request fails. */
const QUIET_TIMEOUT_MS = 20_000;

const HTML = buildWidgetHtml();
const SOURCE = { html: HTML, baseUrl: WIDGET_BASE_URL };

export type TurnstileHostProps = Readonly<{
  /**
   * Web: draws the check at the top of phone screens, for a dialog with its buttons at the bottom.
   * Phones always draw it in the middle.
   */
  topOnPhones?: boolean;
}>;

/**
 * Native: runs the Turnstile bot check in a web view (ADR 0021). It is invisible unless Cloudflare
 * needs a tap; then a small card with the checkbox and a cancel button covers the screen.
 * Mounted at the app root and inside each dialog that calls CHEF, because a dialog covers the root.
 */
export function TurnstileHost(_props: TurnstileHostProps) {
  const { request, interactive, showInteractive } = useTurnstileRequest(QUIET_TIMEOUT_MS);
  if (!request) return null;

  const { id, resolve, reject } = request;

  function onMessage(event: WebViewMessageEvent) {
    const message = parseWidgetMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === 'interactive') {
      Keyboard.dismiss(); // It could cover the card.
      showInteractive();
    } else if (message.type === 'token') resolve(message.token);
    else reject(new Error('Turnstile failed'));
  }

  return (
    <View
      className={
        interactive
          ? 'absolute inset-0 items-center justify-center bg-black/50 p-6'
          : 'absolute -left-[9999px] top-0'
      }
      pointerEvents={interactive ? 'auto' : 'none'}
    >
      <VStack
        space="md"
        className={interactive ? 'w-full max-w-sm rounded-lg bg-background p-6' : ''}
        role={interactive ? 'alertdialog' : undefined}
        aria-modal={interactive}
        aria-label={interactive ? es.chef.botCheckTitle : undefined}
      >
        {interactive ? <Text>{es.chef.botCheckTitle}</Text> : null}
        <View className="h-20 w-80">
          <WebView
            // A new web view per check: a loaded page gives only one token.
            key={id}
            source={SOURCE}
            originWhitelist={['https://*', 'about:*']}
            javaScriptEnabled
            onMessage={onMessage}
            onError={() => reject(new Error('Turnstile web view failed'))}
            // Transparent so the card's theme background shows through.
            style={{ backgroundColor: 'transparent' }}
          />
        </View>
        {interactive ? (
          <Button
            variant="outline"
            className="min-h-11"
            onPress={() => reject(new Error('Turnstile cancelled'))}
          >
            <ButtonText>{es.chef.botCheckCancel}</ButtonText>
          </Button>
        ) : null}
      </VStack>
    </View>
  );
}
