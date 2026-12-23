import { Tabs } from 'expo-router';

import { TABS } from '@/lib/tabs';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        // Every tab mounts at startup, so the first visit to one never shows an empty frame.
        lazy: false,
        animation: 'fade',
      }}
      // The root layout draws the bar, so it also shows on screens outside the tabs.
      tabBar={() => null}
    >
      {TABS.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} options={{ title: tab.title }} />
      ))}
    </Tabs>
  );
}
