import { DMSans_400Regular, DMSans_500Medium, DMSans_700Bold } from '@expo-google-fonts/dm-sans';
import type { FontSource } from 'expo-font';

/** The weights of DM Sans that the app writes with (ADR 0016), to load at startup. */
export const TEXT_FONTS: Record<string, FontSource> = {
  DMSans_400Regular,
  DMSans_500Medium,
  DMSans_700Bold,
};
