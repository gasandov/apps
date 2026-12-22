import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { View } from 'react-native';

import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * Bottom navigation (ADR 0016): the active tab shows its icon on a tinted pill
 * with a bold label; the others are muted. Colors come from theme tokens only.
 */
export function TabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: Readonly<TabBarProps>) {
  return (
    <View
      role="tablist"
      className="flex-row border-t border-border bg-card px-2 pt-2"
      style={{ paddingBottom: Math.max(insets.bottom, 8) }}
    >
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        // expo-router adds `href` to the options; `null` means the tab is hidden.
        if ('href' in options && options.href === null) {
          return null;
        }
        const focused = state.index === index;
        const label = options.title ?? route.name;

        const onPress = () => {
          const event = emitter.emit({
            type: 'tabPress',
            target: route.key,
            canPreventDefault: true,
          });
          if (!focused && !event.defaultPrevented) {
            navigateToTab(route.key);
          }
        };

        return (
          <Pressable
            key={route.key}
            role="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={label}
            onPress={onPress}
            className="min-h-14 flex-1 items-center gap-1 px-1 data-[active=true]:opacity-70 data-[focus-visible=true]:web:outline-2 data-[focus-visible=true]:web:outline-ring"
          >
            <View
              // The ring gives the active tab a shape cue, not only color (Font Awesome Free
              // has no outline versions of most tab icons to swap with, ADR 0018).
              className={`h-8 w-16 items-center justify-center rounded-full border ${focused ? 'border-accent-foreground bg-accent' : 'border-transparent'}`}
            >
              {options.tabBarIcon?.({
                focused,
                color: '',
                size: 20,
              })}
            </View>
            <Text
              size="xs"
              bold={focused}
              className={
                focused ? 'text-center text-accent-foreground' : 'text-center text-muted-foreground'
              }
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
