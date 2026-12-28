/** The page's message for when the app can't start. Outside React, as its scripts may be missing. */
export const START_ERROR_ID = 'start-error';
/** How long the app may take to start once all its scripts have run, however slow the network. */
export const START_LIMIT_MS = 10_000;

/** The parts of `window` that this needs. */
export type StartPage = Readonly<{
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

/**
 * Web page script: shows the message `messageId` in the place of the app if a file of the page is
 * missing, or if the app fails before React can say it. `+html.tsx` inlines it with `toString()`,
 * so it must stand alone: no imports, helpers or outside names.
 */
export function watchStart(page: StartPage, messageId: string, limitMs: number): void {
  let hasStarted = false;
  let hasNoStyles = false;

  function show(isShown: boolean) {
    const message = page.document.getElementById(messageId);
    const root = page.document.getElementById('root');
    if (message !== null && root !== null) {
      message.hidden = !isShown;
      root.hidden = isShown;
    }
  }

  /** Whether the app isn't there: it never started, or React took everything away. */
  const isGone = () => !hasStarted || page.document.getElementById('root')?.childElementCount === 0;

  page.appStarted = () => {
    hasStarted = true;
    show(hasNoStyles);
  };
  page.addEventListener(
    'error',
    ({ target }) => {
      // A file, or an error in the code, whose target is the window.
      const { tagName, rel } = Object(target);
      if (tagName === 'LINK' && rel === 'stylesheet') {
        hasNoStyles = true;
        show(true);
      } else if (tagName === undefined || tagName === 'SCRIPT') {
        if (!hasStarted) {
          show(true);
        }
        // React may still be taking the app away.
        page.setTimeout(() => {
          if (isGone()) {
            show(true);
          }
        }, 0);
      }
    },
    // The errors of files don't bubble.
    true,
  );
  page.addEventListener('load', () => {
    page.setTimeout(() => {
      if (isGone()) {
        show(true);
      }
    }, limitMs);
  });
}
