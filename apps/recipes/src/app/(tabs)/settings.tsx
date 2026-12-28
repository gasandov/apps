import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { type HostInstance, ScrollView, type ScrollViewInstance, View } from 'react-native';

import { useChefUsage } from '@/hooks/use-chef-usage';
import { ChoiceChips, type ChipOption } from '@/components/recipes/choice-chips';
import { SafeAreaView } from '@/components/safe-area-view';
import { StorageCard } from '@/components/storage-card';
import { SyncCard, type SyncLink } from '@/components/sync/sync-card';
import { PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { Button, ButtonText } from '@/components/ui/button';
import { Heading } from '@/components/ui/heading';
import { Pressable } from '@/components/ui/pressable';
import { Text } from '@/components/ui/text';
import { VStack } from '@/components/ui/vstack';
import { es } from '@/i18n/es';
import { COLOR_SCHEMES, parseColorScheme, type ColorScheme } from '@/lib/color-scheme';
import { focusOn } from '@/lib/focus-on';
import { rememberColorScheme } from '@/lib/remember-color-scheme';
import { SYNC_SECTION, takeLinkedCode } from '@/lib/sync/sync-link';
import { useValue } from '@/store/hooks';
import { useAppStore } from '@/store/store-provider';

type SettingSwitchProps = Readonly<{
  label: string;
  valueId: 'showBreakfast' | 'showDinner';
}>;

/** A labeled on/off setting saved in the store; the whole row toggles it. */
function SettingSwitch({ label, valueId }: SettingSwitchProps) {
  const store = useAppStore();
  const value = useValue(valueId);
  function toggle() {
    store.setValue(valueId, !value);
  }
  return (
    <Pressable
      role="switch"
      aria-checked={value}
      aria-label={label}
      onPress={toggle}
      className="min-h-12 flex-row items-center justify-between gap-4 rounded-lg px-1 active:bg-muted/50 web:hover:bg-muted/50 web:focus-visible:ring-2 web:focus-visible:ring-primary"
    >
      <Text className="flex-1">{label}</Text>
      {/* Only shows the state, drawn from theme colors: the row is the control. */}
      <View
        className={`h-7 w-12 justify-center rounded-full px-0.5 ${value ? 'items-end bg-primary' : 'items-start bg-muted-foreground'}`}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        aria-hidden
      >
        <View className="h-6 w-6 rounded-full bg-background" />
      </View>
    </Pressable>
  );
}

const COLOR_SCHEME_OPTIONS: readonly ChipOption<ColorScheme>[] = COLOR_SCHEMES.map((scheme) => ({
  value: scheme,
  label: es.settings.colorSchemes[scheme],
}));

/** Sistema / Claro / Oscuro, saved in the store; the whole app switches at once. */
function ColorSchemeChoice() {
  const store = useAppStore();
  const scheme = parseColorScheme(useValue('colorScheme'));
  return (
    <ChoiceChips
      label={es.settings.colorSchemeLabel}
      options={COLOR_SCHEME_OPTIONS}
      value={scheme}
      // Wraps instead of scrolling sideways, so all three show with large text.
      wrap
      onChange={(chosen) => {
        store.setValue('colorScheme', chosen);
        // Only on a real choice: a store that failed to load must not overwrite the web copy.
        rememberColorScheme(chosen);
      }}
    />
  );
}

/** How many CHEF requests are left today, from the API. Says why when it cannot be read. */
function ChefUsage() {
  const strings = es.settings;
  const { state, reload } = useChefUsage();
  if (state.status === 'loading') {
    return <Text className="text-muted-foreground">{strings.chefLoading}</Text>;
  }
  if (state.status === 'error') {
    return (
      <>
        <Text className="text-muted-foreground">{es.chef.errors[state.kind]}</Text>
        <Button variant="outline" className="min-h-11 self-start" onPress={reload}>
          <ButtonText>{strings.chefRetry}</ButtonText>
        </Button>
      </>
    );
  }
  return (
    <Text role="status">{strings.chefRemaining(state.usage.remaining, state.usage.limit)}</Text>
  );
}

/** Goes to the sync card when a notice or a link asked for it, once. */
function useSyncCardPlace() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const router = useRouter();
  const scroll = useRef<ScrollViewInstance>(null);
  const heading = useRef<HostInstance>(null);
  /** Undefined until the card is drawn. */
  const [top, setTop] = useState<number>();
  const [link, setLink] = useState<SyncLink>();
  useFocusEffect(
    useCallback(() => {
      if (section === SYNC_SECTION && top !== undefined) {
        scroll.current?.scrollTo({ y: top, animated: false });
        focusOn(heading.current);
        router.setParams({ section: undefined });
        // Last, so that its dialog gives the focus back to the card.
        const code = takeLinkedCode();
        if (code !== undefined) setLink({ code });
      }
    }, [section, top, router]),
  );
  return { scroll, heading, setTop, link };
}

export default function SettingsScreen() {
  const strings = es.settings;
  const { scroll, heading, setTop, link } = useSyncCardPlace();
  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      {/* Scrolls, so the last card stays reachable with large text or a short screen. */}
      <ScrollView
        ref={scroll}
        contentContainerClassName={`w-full ${PAGE_WIDTH_CLASS} ${PAGE_PADDING_CLASS} self-center gap-6 py-6`}
      >
        <Heading size="2xl">{strings.title}</Heading>
        <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
          <Heading size="lg">{strings.menuSection}</Heading>
          <Text className="text-muted-foreground">{strings.menuHint}</Text>
          <SettingSwitch label={strings.showBreakfast} valueId="showBreakfast" />
          <SettingSwitch label={strings.showDinner} valueId="showDinner" />
        </VStack>
        <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
          <Heading size="lg">{strings.chefSection}</Heading>
          <Text className="text-muted-foreground">{strings.chefHint}</Text>
          <ChefUsage />
        </VStack>
        <VStack space="sm" className="rounded-xl border border-border bg-card p-4">
          <Heading size="lg">{strings.appearanceSection}</Heading>
          <ColorSchemeChoice />
          {/* After the choices, so it explains an option the user has just seen. */}
          <Text className="text-muted-foreground">{strings.appearanceHint}</Text>
        </VStack>
        <View onLayout={({ nativeEvent }) => setTop(nativeEvent.layout.y)}>
          <SyncCard heading={heading} link={link} />
        </View>
        <StorageCard />
      </ScrollView>
    </SafeAreaView>
  );
}
