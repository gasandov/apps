import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { Button, ButtonText } from '@/components/ui/button';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { WIDGET_BASE_URL, buildWidgetHtml, parseWidgetMessage } from '@/lib/chef/turnstile-widget';
import { registerTurnstileHost, type TokenRequest } from '@/lib/chef/turnstile';

/** Longest the invisible check may take before the request fails. */
const QUIET_TIMEOUT_MS = 20_000;
/** Longest the user gets to tap the checkbox when Cloudflare asks for it. */
const INTERACTIVE_TIMEOUT_MS = 90_000;

const HTML = buildWidgetHtml();
const SOURCE = { html: HTML, baseUrl: WIDGET_BASE_URL };

/**
 * Native: runs the Turnstile bot check in a web view (ADR 0021). It is invisible unless Cloudflare
 * needs a tap; then a small card with the checkbox and a cancel button covers the screen.
 * Mounted once at the app root.
 */
export function TurnstileHost() {
  const [request, setRequest] = useState<TokenRequest | undefined>();
  const [interactive, setInteractive] = useState(false);
  // The request being served, readable from callbacks without re-creating them.
  const current = useRef<TokenRequest | undefined>(undefined);

  useEffect(
    () =>
      registerTurnstileHost((next) => {
        current.current = next;
        setInteractive(false);
        setRequest(next);
      }),
    [],
  );

  const finish = useCallback((outcome: { token: string } | { error: string }) => {
    const active = current.current;
    if (!active) return;
    current.current = undefined;
    setRequest(undefined);
    setInteractive(false);
    if ('token' in outcome) active.resolve(outcome.token);
    else active.reject(new Error(outcome.error));
  }, []);

  useEffect(() => {
    if (!request) return undefined;
    const timer = setTimeout(
      () => finish({ error: 'Turnstile timed out' }),
      interactive ? INTERACTIVE_TIMEOUT_MS : QUIET_TIMEOUT_MS,
    );
    return () => clearTimeout(timer);
  }, [request, interactive, finish]);

  function onMessage(event: WebViewMessageEvent) {
    const message = parseWidgetMessage(event.nativeEvent.data);
    if (!message) return;
    if (message.type === 'interactive') setInteractive(true);
    else if (message.type === 'token') finish({ token: message.token });
    else finish({ error: 'Turnstile failed' });
  }

  if (!request) return null;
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
            source={SOURCE}
            originWhitelist={['https://*', 'about:*']}
            javaScriptEnabled
            onMessage={onMessage}
            onError={() => finish({ error: 'Turnstile web view failed' })}
            // Transparent so the card's theme background shows through.
            style={{ backgroundColor: 'transparent' }}
          />
        </View>
        {interactive ? (
          <Button
            variant="outline"
            className="min-h-11"
            onPress={() => finish({ error: 'Turnstile cancelled' })}
          >
            <ButtonText>{es.chef.botCheckCancel}</ButtonText>
          </Button>
        ) : null}
      </VStack>
    </View>
  );
}
