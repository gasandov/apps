import { COLOR_SCHEMES, parseColorScheme } from '../color-scheme';

describe('parseColorScheme', () => {
  it.each(['system', 'light', 'dark'] as const)('keeps %s', (scheme) => {
    expect(parseColorScheme(scheme)).toBe(scheme);
  });

  it.each([undefined, null, '', 'Dark', 'auto', 1, true, {}])(
    'follows the system for %p',
    (value) => {
      expect(parseColorScheme(value)).toBe('system');
    },
  );

  it('offers system first, then light and dark', () => {
    expect(COLOR_SCHEMES).toEqual(['system', 'light', 'dark']);
  });
});
