import { Tabs } from 'expo-router';

import { Icon, type IconName } from '@/components/icon';
import { TabBar } from '@/components/navigation/tab-bar';
import { es } from '@/i18n/es';

// Font Awesome Free has no outline book, cart or gear, so the active tab is
// shown by the tab bar's pill and label color, not by a filled icon (ADR 0018).
function tabIcon(name: IconName) {
  return function TabIcon({ focused, size }: { readonly focused: boolean; readonly size: number }) {
    return (
      <Icon
        name={name}
        size={size}
        colorClassName={focused ? 'accent-accent-foreground' : 'accent-muted-foreground'}
      />
    );
  };
}

const TABS: readonly { name: string; title: string; icon: IconName; hidden?: boolean }[] = [
  { name: 'index', title: es.tabs.recipes, icon: 'book-open' },
  { name: 'menu', title: es.tabs.menu, icon: 'calendar-days' },
  { name: 'chef', title: es.tabs.chef, icon: 'kitchen-set', hidden: true },
  { name: 'grocery-list', title: es.tabs.groceryList, icon: 'cart-shopping' },
  { name: 'settings', title: es.tabs.settings, icon: 'gear' },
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
          options={{
            title: tab.title,
            tabBarIcon: tabIcon(tab.icon),
            // `href: null` keeps the route (and its deep link) but drops it from the tab bar.
            ...(tab.hidden ? { href: null } : {}),
          }}
        />
      ))}
    </Tabs>
  );
}
