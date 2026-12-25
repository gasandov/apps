import { isSpaceLow, readSpaceUse, roundSpace } from '../space-use';

describe('readSpaceUse', () => {
  it('reads both numbers', () => {
    expect(readSpaceUse({ usage: 20, quota: 100 })).toEqual({ usedBytes: 20, limitBytes: 100 });
  });

  it('accepts using more than the limit', () => {
    expect(readSpaceUse({ usage: 110, quota: 100 })).toBeDefined();
  });

  it.each<[string, StorageEstimate]>([
    ['nothing', {}],
    ['no usage', { quota: 100 }],
    ['no quota', { usage: 20 }],
    ['zero usage', { usage: 0, quota: 100 }],
    ['zero quota', { usage: 20, quota: 0 }],
    ['a negative number', { usage: -1, quota: 100 }],
    ['not a number', { usage: NaN, quota: 100 }],
    ['an endless quota', { usage: 20, quota: Infinity }],
  ])('leaves out an estimate with %s', (_case, estimate) => {
    expect(readSpaceUse(estimate)).toBeUndefined();
  });
});

describe('isSpaceLow', () => {
  it.each([
    [79, false],
    [80, true],
    [110, true],
  ])('with %i%% used: %s', (usedBytes, low) => {
    expect(isSpaceLow({ usedBytes, limitBytes: 100 })).toBe(low);
  });
});

describe('roundSpace', () => {
  it.each([
    [999_999, 0, 'MB'],
    [1_000_000, 1, 'MB'],
    [12_400_000, 12, 'MB'],
    [999_400_000, 999, 'MB'],
    [999_600_000, 1, 'GB'],
    [1_260_000_000, 1.3, 'GB'],
  ])('%i bytes is %d %s', (bytes, amount, unit) => {
    expect(roundSpace(bytes)).toEqual({ amount, unit });
  });
});
