import type { FontSource } from 'expo-font';

import bold from '@/assets/fonts/dm-sans-bold.woff2';
import medium from '@/assets/fonts/dm-sans-medium.woff2';
import regular from '@/assets/fonts/dm-sans-regular.woff2';

/** The same fonts, with all their letters, in the smaller format for browsers. */
export const TEXT_FONTS: Record<string, FontSource> = {
  DMSans_400Regular: regular,
  DMSans_500Medium: medium,
  DMSans_700Bold: bold,
};
