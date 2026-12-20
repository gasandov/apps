'use client';
import React, { useEffect, useLayoutEffect } from 'react';
import { OverlayProvider } from '@gluestack-ui/core/overlay/creator';
import { ToastProvider } from '@gluestack-ui/core/toast/creator';
import { Uniwind } from 'uniwind';
import { script } from './script';

export type ModeType = 'light' | 'dark' | 'system';

const useSafeLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function applyTheme(theme: 'light' | 'dark') {
  script(theme);
  Uniwind.setTheme(theme);
}

/**
 * Applies the color mode on web. The first paint is themed by the script in
 * `src/app/+html.tsx`, which runs before the app loads; a `<script>` rendered
 * here would never run on the client (React warns about it).
 */
export function GluestackUIProvider({
  mode = 'dark',
  ...props
}: {
  readonly mode?: ModeType;
  readonly children?: React.ReactNode;
}) {
  useSafeLayoutEffect(() => {
    if (mode !== 'system') {
      applyTheme(mode);
      return;
    }
    // Follow the system now, and again whenever it changes.
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    applyTheme(media.matches ? 'dark' : 'light');
    const onChange = (event: MediaQueryListEvent) => applyTheme(event.matches ? 'dark' : 'light');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [mode]);

  return (
    <OverlayProvider>
      <ToastProvider>{props.children}</ToastProvider>
    </OverlayProvider>
  );
}
