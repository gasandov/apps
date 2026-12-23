import { usePathname, useRouter } from 'expo-router';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { useKeyboardShown } from '@/hooks/use-keyboard-shown';
import { activeTab, TABS } from '@/lib/tabs';

/**
 * Bottom navigation (ADR 0016), under every screen of the app: the active tab
 * shows its icon on a tinted pill with a bold label; the others are muted.
 * Colors come from theme tokens only.
 */
export function TabBar() {
  const pathname = usePathname();
  const router = useRouter();
  const { bottom } = useSafeAreaInsets();
  const keyboardShown = useKeyboardShown();
  const active = activeTab(pathname);

  // While typing, the space goes to the form.
  if (keyboardShown) {
    return null;
  }
  return (
    <View
      role="tablist"
      className="flex-row border-t border-border bg-card px-2 pt-2"
      style={{ paddingBottom: Math.max(bottom, 8) }}
    >
      {TABS.map((tab) => {
        const focused = tab === active;
        return (
          <Pressable
            key={tab.name}
            role="tab"
            aria-selected={focused}
            accessibilityLabel={tab.title}
            onPress={() => {
              if (pathname !== tab.href) {
                // Back to the tabs already open, not a second copy on top of this screen.
                router.dismissTo(tab.href);
              }
            }}
            className="min-h-14 flex-1 items-center gap-1 px-1 data-[active=true]:opacity-70 data-[focus-visible=true]:web:outline-2 data-[focus-visible=true]:web:outline-ring"
          >
            <View
              // The ring gives the active tab a shape cue, not only color (Font Awesome Free
              // has no outline versions of most tab icons to swap with, ADR 0018).
              className={`h-8 w-16 items-center justify-center rounded-full border ${focused ? 'border-accent-foreground bg-accent' : 'border-transparent'}`}
            >
              <Icon
                name={tab.icon}
                size={20}
                colorClassName={focused ? 'accent-accent-foreground' : 'accent-muted-foreground'}
              />
            </View>
            <Text
              size="xs"
              bold={focused}
              className={
                focused ? 'text-center text-accent-foreground' : 'text-center text-muted-foreground'
              }
            >
              {tab.title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
