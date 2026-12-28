import type { NativeStackHeaderProps } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { HStack } from '@/components/ui/hstack';
import { useGoBack } from '@/hooks/use-go-back';
import { es } from '@/i18n/es';

/**
 * The header of every screen outside the tabs: a round back button (no label,
 * since it only goes back one screen), the title (unless hidden), and the screen's actions
 * (`headerRight`). It is as wide as the page content, so on a wide web window
 * the buttons sit over the content, not at the edges of the window.
 */
export function ScreenHeader({ options }: Readonly<NativeStackHeaderProps>) {
  const { top } = useSafeAreaInsets();
  const goBack = useGoBack();
  // A screen with its own heading passes `headerTitle: ''` and keeps `title` for the browser tab.
  const title =
    typeof options.headerTitle === 'string' ? options.headerTitle : (options.title ?? '');
  return (
    <View className="bg-background" style={{ paddingTop: top }}>
      <HStack
        space="md"
        className={`w-full items-center self-center pb-2.5 pt-6 ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS}`}
      >
        <Button
          variant="outline"
          className="h-11 w-11 rounded-full p-0"
          accessibilityLabel={es.navigation.back}
          onPress={goBack}
        >
          <Icon name="chevron-left" size={18} colorClassName="accent-foreground" />
        </Button>
        {title === '' ? (
          <View className="flex-1" />
        ) : (
          <Heading size="lg" className="min-w-0 flex-1 web:wrap-anywhere">
            {title}
          </Heading>
        )}
        {options.headerRight?.({ canGoBack: true })}
      </HStack>
    </View>
  );
}
