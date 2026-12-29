/** The page's message for when the app can't start. Outside React, as its scripts may be missing. */
export const START_ERROR_ID = 'start-error';
/** What the page shows until the app takes over (`loading-screen.web.tsx`). */
export const SKELETON_ID = 'start-skeleton';
/** Where the app's own scripts and CSS are. */
export const APP_FILES = '/_expo/';
/** How long the app may take to start once all its scripts have run, however slow the network. */
export const START_LIMIT_MS = 10_000;

/** The parts of `window` that this needs. */
export type StartPage = Readonly<{
  location: Readonly<{ origin: string }>;
  document: Readonly<{
    getElementById: (id: string) => { hidden: boolean; readonly childElementCount: number } | null;
  }>;
  addEventListener: (
    event: 'error' | 'load',
    listener: (event: Readonly<{ target: unknown }>) => void,
    capture?: boolean,
  ) => void;
  setTimeout: (action: () => void, ms: number) => unknown;
}> & {
  /** The app calls it when React takes over the page. */
  appStarted?: () => void;
};

declare global {
  interface Window {
    appStarted?: () => void;
  }
}

/** What `watchStart` has to know about the page. */
type StartOptions = Readonly<{
  messageId: string;
  skeletonId: string;
  appFiles: string;
  limitMs: number;
}>;

/**
 * Web page script: shows a message in the place of the app if one of its files is missing, or if
 * it fails before React can say it. Never over an app that works, which may have something unsaved:
 * extensions and network filters make other files and code fail, and an address that nobody knows
 * makes React complain and go on.
 *
 * `+html.tsx` inlines it with `toString()`, so it must stand alone: no imports, helpers or outside
 * names.
 */
export function watchStart(
  page: StartPage,
  { messageId, skeletonId, appFiles, limitMs }: StartOptions,
): void {
  let hasStarted = false;
  let hasNoStyles = false;
  const rootOf = () => page.document.getElementById('root');

  function show(isShown: boolean) {
    const message = page.document.getElementById(messageId);
    const root = rootOf();
    if (message !== null && root !== null) {
      message.hidden = !isShown;
      root.hidden = isShown;
    }
  }

  /** Whether there is only the skeleton, or not even that yet. */
  const isWaiting = () =>
    !hasStarted && (rootOf() === null || page.document.getElementById(skeletonId) !== null);

  function showIfEmpty() {
    if (rootOf()?.childElementCount === 0) {
      show(true);
    }
  }

  page.appStarted = () => {
    hasStarted = true;
    show(hasNoStyles);
  };
  page.addEventListener(
    'error',
    ({ target }) => {
      // A file, or an error in the code, whose target is the window.
      const { tagName, rel, src, href } = Object(target);
      if (tagName !== undefined) {
        const isStyles = tagName === 'LINK' && rel === 'stylesheet';
        const isOurs = String(isStyles ? href : src).startsWith(page.location.origin + appFiles);
        if (!isOurs || !(isStyles || tagName === 'SCRIPT')) {
          return;
        }
        if (isWaiting()) {
          hasNoStyles ||= isStyles;
          show(true);
        }
      }
      // React may still be taking the app away.
      page.setTimeout(showIfEmpty, 0);
    },
    // The errors of files don't bubble.
    true,
  );
  page.addEventListener('load', () => {
    if (hasNoStyles) {
      // It may have failed before the message was in the page.
      show(true);
    }
    page.setTimeout(() => {
      if (isWaiting()) {
        show(true);
      }
      showIfEmpty();
    }, limitMs);
  });
}
