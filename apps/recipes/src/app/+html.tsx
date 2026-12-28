import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

import { script } from '@/components/ui/gluestack-ui-provider/script';
import { es } from '@/i18n/es';
import { COLOR_SCHEME_STORAGE_KEY, readSavedColorScheme } from '@/lib/color-scheme';
import { catchSyncLinks, LINK_MARK, SYNC_ADDRESS } from '@/lib/sync/sync-link';

/**
 * Sets the light or dark theme class before the app's JavaScript loads, so the
 * first paint already has the chosen colors. This file only renders at build
 * time, so the script runs once, as plain HTML.
 */
const themeScript = `(${script.toString()})((${readSavedColorScheme.toString()})(${JSON.stringify(COLOR_SCHEME_STORAGE_KEY)}))`;

/** Takes the code of a sync link out of the address, before anything else loads (decision 0029). */
const linkScript = `(${catchSyncLinks.toString()})(window,${JSON.stringify(LINK_MARK)},${JSON.stringify(SYNC_ADDRESS)})`;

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
        {/* Without one, browsers use the address, and would keep a link's code as the title. */}
        <title>{es.appName}</title>
        <script dangerouslySetInnerHTML={{ __html: linkScript }} />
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
