import { getServerResourceDescriptors } from 'expo-font/build/server';
import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { Children, isValidElement, type PropsWithChildren } from 'react';

import { script } from '@/components/ui/gluestack-ui-provider/script';
import { es } from '@/i18n/es';
import { COLOR_SCHEME_STORAGE_KEY, readSavedColorScheme } from '@/lib/color-scheme';
import { loadFontsAfterPaint } from '@/lib/load-fonts';
import {
  APP_FILES,
  SKELETON_ID,
  START_ERROR_ID,
  START_LIMIT_MS,
  watchStart,
} from '@/lib/start-watch';
import { catchSyncLinks, LINK_MARKS, SYNC_ADDRESS } from '@/lib/sync/sync-link';

/**
 * Sets the light or dark theme class before the app's JavaScript loads, so the
 * first paint already has the chosen colors. This file only renders at build
 * time, so the script runs once, as plain HTML.
 */
const themeScript = `(${script.toString()})((${readSavedColorScheme.toString()})(${JSON.stringify(COLOR_SCHEME_STORAGE_KEY)}))`;

/** Takes what a sync link or Google's answer brings out of the address, before anything else loads (decision 0029). */
const linkScript = `(${catchSyncLinks.toString()})(window,${JSON.stringify(LINK_MARKS)},${JSON.stringify(SYNC_ADDRESS)})`;

/** Says that the app can't start, instead of showing its skeleton for ever. */
const startScript = `(${watchStart.toString()})(window,${JSON.stringify({ messageId: START_ERROR_ID, skeletonId: SKELETON_ID, appFiles: APP_FILES, limitMs: START_LIMIT_MS })})`;

/**
 * For when the app's CSS doesn't arrive either. In the first layer, so that the CSS wins if it does:
 * until then, the browser's own colors for the light or dark theme.
 */
const startStyle = `
@layer start {
  #${START_ERROR_ID}:not([hidden]) {
    position: fixed; inset: 0; display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 16px; padding: 24px; text-align: center;
    font-family: system-ui, sans-serif; background: Canvas; color: CanvasText;
  }
}
#root[hidden] { display: none; }`;

/** Downloads the fonts right after the skeleton is painted. */
const fontsScript = `(${loadFontsAfterPaint.toString()})(window)`;

/** What Expo calls the node with the fonts' CSS and their preloads. */
const EXPO_FONTS_KEY = 'font-resources';

/**
 * The fonts' CSS, without the preloads that Expo adds: they delay the first paint. Should Expo
 * rename its node, the preloads would be back, and nothing else would change.
 */
function FontFaces() {
  return getServerResourceDescriptors().map((resource) =>
    resource.type === 'style' ? (
      <style
        key={resource.id}
        id={resource.id}
        dangerouslySetInnerHTML={{ __html: resource.css }}
      />
    ) : null,
  );
}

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
        <script dangerouslySetInnerHTML={{ __html: startScript }} />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <style dangerouslySetInnerHTML={{ __html: startStyle }} />
        <ScrollViewStyleReset />
        <noscript>
          <style>{'#root { display: none; }'}</style>
        </noscript>
        <script dangerouslySetInnerHTML={{ __html: fontsScript }} />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {/* Before the scripts, which may fail as soon as they are read. */}
        <div id={START_ERROR_ID} hidden role="alert" className="bg-background text-foreground">
          <h1 className="m-0 font-heading text-xl">{es.loadError.appTitle}</h1>
          <p className="m-0 max-w-sm font-body text-base text-muted-foreground">
            {es.loadError.message}
          </p>
          {/* An empty address is this same page, from the server. */}
          <a
            href=""
            className="rounded-md bg-primary px-4 py-3 font-sans-bold text-sm text-primary-foreground no-underline"
          >
            {es.loadError.reload}
          </a>
        </div>
        <noscript>
          <div className="min-h-screen bg-background">
            <p className="m-0 p-6 text-center font-body text-foreground">{es.loadError.noScript}</p>
          </div>
        </noscript>
        {Children.map(bodyNodes, (node) =>
          isValidElement(node) && node.key === EXPO_FONTS_KEY ? (
            <FontFaces key={EXPO_FONTS_KEY} />
          ) : (
            node
          ),
        )}
      </body>
    </html>
  );
}
