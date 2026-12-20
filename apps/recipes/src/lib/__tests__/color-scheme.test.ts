import {
  COLOR_SCHEME_STORAGE_KEY,
  COLOR_SCHEMES,
  parseColorScheme,
  readSavedColorScheme,
} from '../color-scheme';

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

describe('readSavedColorScheme as a page script', () => {
  /** Runs the function from its source text alone, as `+html.tsx` inlines it. */
  function runStandalone(window: unknown): unknown {
    const source = `return (${readSavedColorScheme.toString()})(${JSON.stringify(COLOR_SCHEME_STORAGE_KEY)});`;
    return new Function('window', source)(window);
  }

  function windowWith(saved: string | null) {
    return {
      localStorage: {
        getItem: (key: string) => (key === COLOR_SCHEME_STORAGE_KEY ? saved : null),
      },
    };
  }

  it.each(['light', 'dark'])('returns the saved %s', (saved) => {
    expect(runStandalone(windowWith(saved))).toBe(saved);
  });

  it.each([null, 'system', 'sepia'])('follows the system when %p is saved', (saved) => {
    expect(runStandalone(windowWith(saved))).toBe('system');
  });

  it('follows the system when storage is blocked', () => {
    const blocked = {
      get localStorage(): never {
        throw new Error('SecurityError');
      },
    };
    expect(runStandalone(blocked)).toBe('system');
  });
});
