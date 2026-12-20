import '@/global.css';

import {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_700Bold,
  useFonts,
} from '@expo-google-fonts/dm-sans';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaListener } from 'react-native-safe-area-context';
import { Uniwind, useCSSVariable } from 'uniwind';

import { GluestackUIProvider } from '@/components/ui/gluestack-ui-provider';
import { es } from '@/i18n/es';
import { StoreProvider } from '@/store/store-provider';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    DMSans_400Regular,
    DMSans_500Medium,
    DMSans_700Bold,
  });
  const [background, foreground] = useCSSVariable(['--color-background', '--color-foreground']);
  const fontsReady = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (fontsReady) void SplashScreen.hideAsync();
  }, [fontsReady]);

  // A font that fails to load must not block the app: it falls back to the system font.
  if (!fontsReady) return null;

  return (
    <SafeAreaListener onChange={({ insets }) => Uniwind.updateInsets(insets)}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <GluestackUIProvider mode="system">
          <StoreProvider>
            <Stack
              screenOptions={{
                headerBackTitle: es.tabs.recipes,
                // Theme colors and DM Sans for the native header (ADR 0016).
                headerStyle:
                  background === undefined ? undefined : { backgroundColor: String(background) },
                headerTintColor: foreground === undefined ? undefined : String(foreground),
                headerTitleStyle: { fontFamily: 'DMSans_700Bold' },
                headerShadowVisible: false,
              }}
            >
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
              <Stack.Screen name="recipes/[id]" options={{ title: '' }} />
              <Stack.Screen name="recipes/new" options={{ title: es.recipeForm.newTitle }} />
              <Stack.Screen name="recipes/edit/[id]" options={{ title: es.recipeForm.editTitle }} />
              <Stack.Screen
                name="menu/add"
                options={{ title: es.dishForm.addTitle, headerBackTitle: es.tabs.menu }}
              />
              <Stack.Screen
                name="menu/dish/[id]"
                options={{ title: es.dishForm.editTitle, headerBackTitle: es.tabs.menu }}
              />
            </Stack>
          </StoreProvider>
        </GluestackUIProvider>
      </GestureHandlerRootView>
    </SafeAreaListener>
  );
}
