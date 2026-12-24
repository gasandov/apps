import { createMergeableStore } from 'tinybase';
import { describe, expect, it } from 'vitest';
import { hasLoadableValues, isReserved, MARK } from './stored-values';

const message = (value: string) =>
  `\n${JSON.stringify(['id', 3, [[{ t: [{ r: [{ c: [value] }] }] }], [{}], 1]])}`;

describe('values that can be stored', () => {
  it('accepts everything a TinyBase store can hold', () => {
    const store = createMergeableStore();
    store.setRow('t', 'r', {
      text: `a ${MARK} inside`,
      object: { b: 1, 2: [`${MARK}x`, '\uFFFC', '"', 'ñ'] },
      list: [1.5, -0, 1e21, null, true],
    });
    const [tables] = store.getMergeableTableDiff({});
    expect(hasLoadableValues(`\n${JSON.stringify(tables)}`)).toBe(true);
    expect(hasLoadableValues('\n["id",1,""]')).toBe(true);
  });

  it.each([
    ['a marked string', `${MARK}"${MARK}x"`],
    ['a marked number', `${MARK}5`],
    ['broken JSON', `${MARK}{bad`],
    ['only the mark', MARK],
    ['JSON that would be stored in another form', `${MARK}{ "a": 1 }`],
  ])('refuses %s', (_name, value) => {
    expect(hasLoadableValues(message(value))).toBe(false);
    expect(hasLoadableValues(message(value).replace(MARK, '\\uFffD'))).toBe(false);
  });

  it('knows the strings TinyBase keeps for itself', () => {
    expect([`${MARK}x`, '\uFFFC'].map(isReserved)).toEqual([true, true]);
    expect(['', 'x', `x${MARK}`, '\uFFFCx', undefined, 1].map(isReserved)).not.toContain(true);
  });
});
