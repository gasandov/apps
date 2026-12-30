import '@/global.css';

import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, type Theme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { type ColorValue, Platform, View } from 'react-native';
import { SafeAreaListener } from 'react-native-safe-area-context';
import { Uniwind, useCSSVariable, useUniwind } from 'uniwind';

import { TurnstileHost } from '@/components/chef/turnstile-host';
import { GestureRoot } from '@/components/gesture-root';
import { ICON_FONTS } from '@/components/icon-font';
import { AppError, ScreenError } from '@/components/load-error';
import { LoadingScreen } from '@/components/loading-screen';
import { ScreenHeader } from '@/components/navigation/screen-header';
import { NoticeBar } from '@/components/notice-bar';
import { TabBar } from '@/components/navigation/tab-bar';
import { TEXT_FONTS } from '@/components/text-font';
import { AddRecipeProvider } from '@/components/recipes/add/add-recipe-provider';
import { CloudPhotosProvider } from '@/components/recipes/cloud-photos-provider';
import { AppSync } from '@/components/sync/app-sync';
import { GluestackUIProvider } from '@/components/ui/gluestack-ui-provider';
import { useExpiredRecipes } from '@/hooks/use-expired-recipes';
import { es } from '@/i18n/es';
import { parseColorScheme } from '@/lib/color-scheme';
import { appMembership } from '@/lib/sync/app-membership';
import { useValue } from '@/store/hooks';
import { StoreProvider } from '@/store/store-provider';

void SplashScreen.preventAutoHideAsync();

const isWeb = Platform.OS === 'web';

/**
 * On web, a screen loads when it is first opened, which fails with no network or if the page has
 * been open since before a deploy. Without these, the whole page would go blank. Only that screen
 * fails, so the rest of the app, with what isn't saved yet, stays.
 */
export const unstable_settings = { screenErrorBoundary: isWeb ? ScreenError : undefined };
/** For what fails outside the screens. */
export const ErrorBoundary = isWeb ? AppError : undefined;

/** Longest the splash stays up while the app loads. */
const SPLASH_TIMEOUT_MS = 8000;

/** A theme color as React Navigation wants it, or the fallback before the CSS loads. */
function colorOf(value: string | number | undefined, fallback: ColorValue): ColorValue {
  return value === undefined ? fallback : String(value);
}

/**
 * React Navigation's colors, taken from the app's theme tokens, so screens and
 * the frames before a screen paints use the app background, not React
 * Navigation's light gray.
 */
function useNavigationTheme(): Theme {
  const { theme } = useUniwind();
  const [background, card, foreground, border, primary] = useCSSVariable([
    '--color-background',
    '--color-card',
    '--color-foreground',
    '--color-border',
    '--color-primary',
  ]);
  return useMemo(() => {
    const base = theme === 'dark' ? DarkTheme : DefaultTheme;
    return {
      ...base,
      colors: {
        ...base.colors,
        background: colorOf(background, base.colors.background),
        card: colorOf(card, base.colors.card),
        text: colorOf(foreground, base.colors.text),
        border: colorOf(border, base.colors.border),
        primary: colorOf(primary, base.colors.primary),
      },
    };
  }, [theme, background, card, foreground, border, primary]);
}

function AppNavigator() {
  const navigationTheme = useNavigationTheme();
  return (
    <ThemeProvider value={navigationTheme}>
      <View className="flex-1 bg-background">
        <View className="flex-1">
          <Stack
            screenOptions={{
              // One header for every screen outside the tabs, as wide as the page content.
              header: (props) => <ScreenHeader {...props} />,
            }}
          >
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="recipes/[id]" options={{ title: '' }} />
            <Stack.Screen name="recipes/cook" options={{ title: es.cookWith.title }} />
            {/* Old addresses that only open the «Nueva receta» dialog, so they show nothing. */}
            <Stack.Screen name="recipes/dictate" options={{ headerShown: false }} />
            <Stack.Screen name="recipes/import" options={{ headerShown: false }} />
            <Stack.Screen name="recipes/new" options={{ title: es.recipeForm.newTitle }} />
            <Stack.Screen name="recipes/deleted" options={{ title: es.deletedRecipes.title }} />
            <Stack.Screen name="recipes/photos/[id]" options={{ title: es.previousPhotos.title }} />
            <Stack.Screen name="recipes/edit/[id]" options={{ title: es.recipeForm.editTitle }} />
            <Stack.Screen name="menu/add" options={{ title: es.dishForm.addTitle }} />
            <Stack.Screen name="menu/dish/[id]" options={{ title: es.dishForm.editTitle }} />
            <Stack.Screen name="+not-found" options={{ title: es.notFound.title }} />
          </Stack>
        </View>
        {/* Here and not in a screen: forms close before a save finishes. */}
        <NoticeBar />
        <TabBar />
      </View>
    </ThemeProvider>
  );
}

/**
 * Applies the light/dark choice saved in Ajustes (ADR 0019). It sits inside
 * StoreProvider to read it. While saved data loads, the native splash covers
 * the screen, and on web the page script in `+html.tsx` has already applied
 * the saved choice.
 */
function ThemedApp() {
  const scheme = parseColorScheme(useValue('colorScheme'));
  const { theme } = useUniwind();
  useExpiredRecipes();
  return (
    <GluestackUIProvider mode={scheme}>
      <StatusBar style={theme === 'dark' ? 'light' : 'dark'} />
      <CloudPhotosProvider>
        <AddRecipeProvider>
          <AppNavigator />
        </AddRecipeProvider>
      </CloudPhotosProvider>
      {/* Runs the CHEF bot check on phones; draws nothing unless Cloudflare needs a tap. */}
      <TurnstileHost />
    </GluestackUIProvider>
  );
}

export default function RootLayout() {
  // Together, so icons never pop in after the first paint. On web, the page itself asks for them.
  const [fontsLoaded, fontError] = useFonts({ ...TEXT_FONTS, ...ICON_FONTS });
  // A font that fails to load must not block the app: it falls back to the system font.
  const fontsReady = fontsLoaded || fontError !== null;
  const [storeReady, setStoreReady] = useState(false);
  const markStoreReady = useCallback(() => setStoreReady(true), []);

  // For the page's script, which says so if the app can't start. Here, because every address has it.
  useEffect(() => {
    if (isWeb) window.appStarted?.();
  }, []);
  // The splash stays up until the first screen can show (fonts and saved data);
  // web has no splash, so it shows the loading screen instead.
  useEffect(() => {
    if (fontsReady && storeReady) void SplashScreen.hideAsync();
  }, [fontsReady, storeReady]);
  // If device storage never answers, the loading screen replaces the splash
  // rather than the app hanging on it.
  useEffect(() => {
    const timer = setTimeout(() => void SplashScreen.hideAsync(), SPLASH_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <SafeAreaListener onChange={({ insets }) => Uniwind.updateInsets(insets)}>
      <GestureRoot style={{ flex: 1 }}>
        {/* One loading screen for both waits, so the spinner doesn't restart. */}
        {fontsReady ? null : <LoadingScreen />}
        <StoreProvider fallback={fontsReady ? <LoadingScreen /> : null} onReady={markStoreReady}>
          {/* Named here, and not only inside, so that it exists before the recipes load. */}
          <AppSync membership={appMembership}>{fontsReady ? <ThemedApp /> : null}</AppSync>
        </StoreProvider>
      </GestureRoot>
    </SafeAreaListener>
  );
}
