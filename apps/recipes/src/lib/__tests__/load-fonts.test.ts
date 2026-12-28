import { type FontsPage, loadFontsAfterPaint } from '../load-fonts';

/** Opens a page with these fonts. */
function openPage(fonts: FontsPage['document']['fonts']) {
  const frames: (() => void)[] = [];
  const timers: (() => void)[] = [];
  const page: FontsPage = {
    document: { fonts },
    requestAnimationFrame: (action) => frames.push(action),
    setTimeout: (action) => timers.push(action),
  };
  // As `+html.tsx` does: from its text, so it can't use anything around it.
  const run: unknown = new Function(`return (${loadFontsAfterPaint.toString()})`)();
  if (typeof run !== 'function') throw new Error('Not a function');
  run(page);
  return {
    /** Timers that are waiting run before the frame does. */
    paint: () => {
      timers.splice(0).forEach((timer) => timer());
      frames.splice(0).forEach((frame) => frame());
    },
    runTimers: () => timers.splice(0).forEach((timer) => timer()),
  };
}

test('downloads every font, only after the first paint, and survives one that fails', async () => {
  const good = { load: jest.fn(() => Promise.resolve()) };
  const bad = { load: jest.fn(() => Promise.reject(new Error('No network'))) };
  const page = openPage([bad, good]);
  page.paint();
  expect(good.load).not.toHaveBeenCalled();
  page.runTimers();
  await Promise.resolve();
  expect(bad.load).toHaveBeenCalledTimes(1);
  expect(good.load).toHaveBeenCalledTimes(1);
});

test('does nothing in a browser that has no list of fonts', () => {
  const page = openPage(undefined);
  page.paint();
  expect(() => page.runTimers()).not.toThrow();
});
