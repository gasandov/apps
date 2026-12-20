import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';

import { TabBar } from '@/components/navigation/tab-bar';
import { ThemedIonicons } from '@/components/themed-icon';
import { es } from '@/i18n/es';

type IconName = ComponentProps<typeof ThemedIonicons>['name'];

function tabIcon(name: IconName, activeName: IconName) {
  return function TabIcon({ focused }: { readonly focused: boolean }) {
    return (
      <ThemedIonicons
        name={focused ? activeName : name}
        size={22}
        colorClassName={focused ? 'accent-accent-foreground' : 'accent-muted-foreground'}
      />
    );
  };
}

const TABS: readonly { name: string; title: string; icon: IconName; activeIcon: IconName }[] = [
  { name: 'index', title: es.tabs.recipes, icon: 'book-outline', activeIcon: 'book' },
  { name: 'menu', title: es.tabs.menu, icon: 'calendar-outline', activeIcon: 'calendar' },
  { name: 'grocery-list', title: es.tabs.groceryList, icon: 'cart-outline', activeIcon: 'cart' },
  { name: 'settings', title: es.tabs.settings, icon: 'settings-outline', activeIcon: 'settings' },
];

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Every tab mounts at startup, so the first visit to one never shows an empty frame.
        lazy: false,
        animation: 'fade',
      }}
      tabBar={(props) => <TabBar {...props} />}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{ title: tab.title, tabBarIcon: tabIcon(tab.icon, tab.activeIcon) }}
        />
      ))}
    </Tabs>
  );
}
