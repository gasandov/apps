import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

import { script } from '@/components/ui/gluestack-ui-provider/script';
import { COLOR_SCHEME_STORAGE_KEY } from '@/lib/color-scheme';

/**
 * Reads the light/dark choice the app copied to local storage (ADR 0019), or
 * 'system' when there is none or storage is blocked. Inlined as page script,
 * so it must stand alone.
 */
function savedColorScheme(key: string): string {
  try {
    const saved = window.localStorage.getItem(key);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

/**
 * Sets the light or dark theme class before the app's JavaScript loads, so the
 * first paint already has the chosen colors. This file only renders at build
 * time, so the script runs once, as plain HTML.
 */
const themeScript = `(${script.toString()})((${savedColorScheme.toString()})(${JSON.stringify(COLOR_SCHEME_STORAGE_KEY)}))`;

/**
 * Root HTML for the static web build: sets the page language to Mexican Spanish.
 * `headNodes` and `bodyNodes` carry the app's CSS and JavaScript; without them
 * the page renders but never loads the app.
 */
export default function Root({ children }: Readonly<PropsWithChildren>) {
  const { htmlAttributes, headNodes, bodyAttributes, bodyNodes } = useServerDocumentContext();
  return (
    <html {...htmlAttributes} lang="es-MX">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <ScrollViewStyleReset />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}
