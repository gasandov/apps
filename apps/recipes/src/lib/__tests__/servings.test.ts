import {
  batchServings,
  MAX_SERVINGS,
  MIN_SERVINGS,
  parseServingsParam,
  stepServings,
} from '../servings';

describe('stepServings', () => {
  it('adds and removes servings', () => {
    expect(stepServings(4, 1)).toBe(5);
    expect(stepServings(4, -1)).toBe(3);
  });

  it(`never goes below ${MIN_SERVINGS} or above ${MAX_SERVINGS}`, () => {
    expect(stepServings(1, -1)).toBe(MIN_SERVINGS);
    expect(stepServings(99, 1)).toBe(MAX_SERVINGS);
  });

  it('rounds a fractional base to whole servings', () => {
    expect(stepServings(2.5, 1)).toBe(4);
  });
});

describe('parseServingsParam', () => {
  it('reads servings from a screen address, kept in range', () => {
    expect(parseServingsParam('6', 4)).toBe(6);
    expect(parseServingsParam('0', 4)).toBe(MIN_SERVINGS);
    expect(parseServingsParam('500', 4)).toBe(MAX_SERVINGS);
  });

  it('falls back when missing or not a number', () => {
    expect(parseServingsParam(undefined, 4)).toBe(4);
    expect(parseServingsParam('', 4)).toBe(4);
    expect(parseServingsParam('muchas', 3)).toBe(3);
  });
});

describe('batchServings', () => {
  it('covers every day the dish is eaten', () => {
    expect(batchServings({ servings: 4, days: 1 })).toBe(4);
    expect(batchServings({ servings: 4, days: 3 })).toBe(12);
  });

  it(`stops at ${MAX_SERVINGS}`, () => {
    expect(batchServings({ servings: 50, days: 3 })).toBe(MAX_SERVINGS);
  });
});
