import type { PropsWithChildren } from 'react';
import { View } from 'react-native';

import { GRID_PADDING_CLASS, PAGE_PADDING_CLASS, PAGE_WIDTH_CLASS } from '@/components/page-width';
import { es } from '@/i18n/es';
import { SKELETON_ID } from '@/lib/start-watch';
import { TABS } from '@/lib/tabs';

/** The gray shape of something that isn't here yet. */
function Shape({ className, children }: Readonly<PropsWithChildren<{ className: string }>>) {
  return <View className={`bg-border motion-safe:animate-pulse ${className}`}>{children}</View>;
}

/** Enough for a wide screen; what doesn't fit is cut off. */
const CARDS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * What the page shows until the recipes are ready. It is in its HTML, so it needs no JavaScript.
 *
 * It is the same for every address, because the server sends the same page for all those with an
 * ID: a title, a field and cards, with the tab bar where the real one goes. It must not depend on
 * the address or the window, or React would find another thing in the HTML.
 */
export function LoadingScreen() {
  return (
    <View
      id={SKELETON_ID}
      role="progressbar"
      aria-label={es.loading}
      className="flex-1 bg-background"
    >
      <View aria-hidden className="flex-1 overflow-hidden">
        <View className={`w-full gap-3 self-center pt-6 ${PAGE_PADDING_CLASS} ${PAGE_WIDTH_CLASS}`}>
          <Shape className="h-4 w-36 rounded-md" />
          <Shape className="h-7 w-40 rounded-md" />
          <Shape className="h-field w-full rounded-lg" />
          <View className="flex-row gap-2">
            <Shape className="h-11 w-43 rounded-md" />
            <Shape className="h-11 w-24 rounded-md" />
          </View>
        </View>
        <View
          className={`w-full flex-row flex-wrap self-center pt-2 ${GRID_PADDING_CLASS} ${PAGE_WIDTH_CLASS}`}
        >
          {CARDS.map((card) => (
            // As many in a row as `gridColumns` says.
            <View key={card} className="w-1/2 gap-2 p-1.5 min-[900px]:w-1/3 min-[1350px]:w-1/4">
              <Shape className="aspect-[4/3] w-full rounded-xl" />
              <Shape className="h-4 w-3/4 rounded-md" />
              <Shape className="mb-3 h-3 w-1/2 rounded-md" />
            </View>
          ))}
        </View>
      </View>
      <View aria-hidden className="flex-row border-t border-border bg-card px-2 pb-2 pt-2">
        {TABS.map(({ name }) => (
          <View key={name} className="min-h-14 flex-1 items-center gap-1 px-1">
            <Shape className="h-8 w-16 rounded-full" />
            <Shape className="h-3 w-12 rounded-md" />
          </View>
        ))}
      </View>
    </View>
  );
}
