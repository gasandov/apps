import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

import { script } from '@/components/ui/gluestack-ui-provider/script';
import { COLOR_SCHEME_STORAGE_KEY, readSavedColorScheme } from '@/lib/color-scheme';

/**
 * Sets the light or dark theme class before the app's JavaScript loads, so the
 * first paint already has the chosen colors. This file only renders at build
 * time, so the script runs once, as plain HTML.
 */
const themeScript = `(${script.toString()})((${readSavedColorScheme.toString()})(${JSON.stringify(COLOR_SCHEME_STORAGE_KEY)}))`;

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
