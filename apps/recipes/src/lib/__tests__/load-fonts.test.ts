import { type FontsPage, loadFontsAfterPaint } from '../load-fonts';

test('downloads every font, only after the first paint, and survives one that fails', async () => {
  const frames: (() => void)[] = [];
  const timers: (() => void)[] = [];
  const good = { load: jest.fn(() => Promise.resolve()) };
  const bad = { load: jest.fn(() => Promise.reject(new Error('No network'))) };
  const page: FontsPage = {
    document: { fonts: [bad, good] },
    requestAnimationFrame: (action) => frames.push(action),
    setTimeout: (action) => timers.push(action),
  };
  // As `+html.tsx` does: from its text, so it can't use anything around it.
  const run: unknown = new Function(`return (${loadFontsAfterPaint.toString()})`)();
  if (typeof run !== 'function') throw new Error('Not a function');

  run(page);
  frames.forEach((frame) => frame());
  expect(good.load).not.toHaveBeenCalled();
  timers.forEach((timer) => timer());
  await Promise.resolve();
  expect(bad.load).toHaveBeenCalledTimes(1);
  expect(good.load).toHaveBeenCalledTimes(1);
});
