import { readFontScale } from '../use-font-scale.web';

const setGlobals = (globals: object) => Object.assign(globalThis, globals);
const original = { window: globalThis.window, document: globalThis.document };
afterEach(() => setGlobals(original));

it.each([
  ['16px', 1],
  ['32px', 2],
  ['', 1],
])('reads the text size of the page: «%s»', (fontSize, scale) => {
  setGlobals({ window: { getComputedStyle: () => ({ fontSize }) }, document: {} });
  expect(readFontScale()).toBe(scale);
});

it('is normal where there is no page', () => {
  setGlobals({ window: undefined });
  expect(readFontScale()).toBe(1);
  setGlobals({ window: {} });
  expect(readFontScale()).toBe(1);
});
