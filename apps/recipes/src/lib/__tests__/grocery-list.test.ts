import type { IngredientLine } from '@/store/recipes';

import {
  buildGroceryList,
  groupBySection,
  isStillTicked,
  type GroceryDish,
  type GroceryEntry,
} from '../grocery-list';
import type { UnitCode } from '@apps/shared';

function line(
  quantity: number | null,
  unit: UnitCode | null,
  ingredientName: string,
  scalable = quantity !== null,
): IngredientLine {
  return { quantity, unit, ingredientName, note: '', scalable };
}

function dish(baseServings: number, servings: number, lines: IngredientLine[]): GroceryDish {
  return { baseServings, servings, lines };
}

/** The list as "name: quantity unit" strings, easy to compare. */
function summary(entries: readonly GroceryEntry[]): string[] {
  return entries.map(({ name, quantity, unit }) =>
    [name, quantity ?? '-', unit ?? ''].join(' ').trim(),
  );
}

describe('buildGroceryList', () => {
  it('adds amounts with no unit to pieces', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(2, null, 'huevos')]),
      dish(4, 4, [line(3, 'piece', 'huevo')]),
    ]);
    expect(summary(list)).toEqual(['huevo 5 piece']);
  });

  it('is empty for a week with no dishes', () => {
    expect(buildGroceryList([])).toEqual([]);
  });

  it('scales each dish to its servings (500 g for 4 → 1 kg for 8)', () => {
    const list = buildGroceryList([dish(4, 8, [line(500, 'g', 'pasta')])]);
    expect(list).toEqual([
      { key: 'pasta|mass', name: 'pasta', quantity: 1, unit: 'kg', section: 'pantry' },
    ]);
  });

  it('adds the same ingredient across dishes, ignoring case and accents', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(300, 'g', 'Jitomate')]),
      dish(2, 4, [line(250, 'g', 'jitomate')]),
      dish(4, 2, [line(2, 'piece', 'limón')]),
      dish(4, 4, [line(1, 'piece', 'Limon')]),
    ]);
    expect(summary(list)).toEqual(['Jitomate 800 g', 'limón 2 piece']);
  });

  it('merges plurals with singulars and lists them under the singular name', () => {
    const list = buildGroceryList([
      dish(4, 4, [
        line(3, null, 'huevos'),
        line(4, 'piece', 'jitomates'),
        line(2, 'piece', 'limones'),
      ]),
      dish(4, 4, [line(2, null, 'huevo'), line(1, 'piece', 'jitomate'), line(1, 'piece', 'limón')]),
    ]);
    expect(summary(list)).toEqual(['jitomate 5 piece', 'limón 3 piece', 'huevo 5 piece']);
  });

  it('merges plurals of several words, and plurals with no singular in the week', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(2, 'piece', 'chiles poblanos'), line(4, 'piece', 'nopales')]),
      dish(4, 4, [line(1, 'piece', 'Chile poblano'), line(200, 'g', 'nueces')]),
    ]);
    expect(list.map(({ key, name, quantity }) => [key, name, quantity])).toEqual([
      ['chile poblano|piece', 'Chile poblano', 3],
      ['nopal|piece', 'nopales', 4],
      ['nuez|mass', 'nueces', 200],
    ]);
  });

  it('rounds a total that crosses into the next unit (998 g → 1 kg)', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(498, 'g', 'carne')]),
      dish(4, 4, [line(500, 'g', 'carne')]),
    ]);
    expect(summary(list)).toEqual(['carne 1 kg']);
  });

  it('does not cut names that merely end in "s"', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(200, 'g', 'arroz'), line(100, 'g', 'ejotes')]),
    ]);
    expect(summary(list)).toEqual(['ejotes 100 g', 'arroz 200 g']);
  });

  it('adds g with kg and ml with l, and shows the readable unit', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(750, 'g', 'harina'), line(500, 'ml', 'leche')]),
      dish(4, 4, [line(0.5, 'kg', 'harina'), line(1, 'l', 'leche')]),
    ]);
    expect(summary(list)).toEqual(['leche 1.5 l', 'harina 1.25 kg']);
  });

  it('lists incompatible units of the same ingredient on separate lines', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(200, 'g', 'azúcar'), line(2, 'cup', 'azúcar'), line(3, 'tbsp', 'azúcar')]),
      dish(4, 4, [line(1, 'cup', 'azucar')]),
    ]);
    expect(summary(list)).toEqual(['azúcar 200 g', 'azúcar 3 cup', 'azúcar 3 tbsp']);
    expect(new Set(list.map((entry) => entry.key)).size).toBe(3);
  });

  it('rounds totals per unit after adding them up', () => {
    // 3 × 1/3 egg would be 1; 3 × 33.3 g of butter → 100 g; ¾ + ¾ cups → 1 ½.
    const list = buildGroceryList([
      dish(3, 1, [line(1, null, 'huevo'), line(100, 'g', 'mantequilla')]),
      dish(3, 1, [line(1, null, 'huevo'), line(100, 'g', 'mantequilla')]),
      dish(3, 1, [line(1, null, 'huevo'), line(100, 'g', 'mantequilla')]),
      dish(4, 3, [line(1, 'cup', 'leche')]),
      dish(4, 3, [line(1, 'cup', 'leche')]),
    ]);
    expect(summary(list)).toEqual(['huevo 1 piece', 'leche 1.5 cup', 'mantequilla 100 g']);
  });

  it('keeps the amount of lines that do not scale, once per dish', () => {
    const list = buildGroceryList([
      dish(4, 8, [line(2, null, 'hoja de laurel', false)]),
      dish(4, 2, [line(1, null, 'hoja de laurel', false)]),
    ]);
    expect(summary(list)).toEqual(['hoja de laurel 3 piece']);
  });

  it('lists "al gusto" ingredients once, without an amount', () => {
    const list = buildGroceryList([
      dish(4, 8, [line(null, null, 'sal'), line(null, null, 'pimienta')]),
      dish(4, 4, [line(null, null, 'Sal')]),
    ]);
    expect(list).toEqual([
      { key: 'pimienta|none', name: 'pimienta', quantity: null, unit: null, section: 'spices' },
      { key: 'sal|none', name: 'sal', quantity: null, unit: null, section: 'spices' },
    ]);
  });

  it('drops the "al gusto" line when another dish gives the ingredient an amount', () => {
    const list = buildGroceryList([
      dish(4, 4, [line(null, null, 'sal')]),
      dish(4, 4, [line(1, 'tsp', 'sal')]),
    ]);
    expect(summary(list)).toEqual(['sal 1 tsp']);
  });

  it('counts the same recipe twice when it is planned twice', () => {
    const pasta = [line(500, 'g', 'pasta')];
    expect(summary(buildGroceryList([dish(4, 4, pasta), dish(4, 4, pasta)]))).toEqual([
      'pasta 1 kg',
    ]);
  });

  it('sorts by store section, then by name', () => {
    const list = buildGroceryList([
      dish(4, 4, [
        line(1, 'piece', 'servilletas'),
        line(500, 'g', 'pollo'),
        line(1, 'piece', 'cebolla'),
        line(2, 'piece', 'ajo'),
        line(200, 'g', 'arroz'),
      ]),
    ]);
    expect(list.map((entry) => [entry.name, entry.section])).toEqual([
      ['ajo', 'produce'],
      ['cebolla', 'produce'],
      ['pollo', 'meat'],
      ['arroz', 'pantry'],
      ['servilletas', 'other'],
    ]);
  });

  it('uses the sections the user chose', () => {
    const list = buildGroceryList(
      [dish(4, 4, [line(1, 'piece', 'servilletas')])],
      new Map([['servilleta', 'pantry']]),
    );
    expect(list[0]?.section).toBe('pantry');
  });

  it('ignores blank names and treats bad servings as no scaling', () => {
    const list = buildGroceryList([dish(0, 4, [line(100, 'g', 'pasta'), line(1, 'g', '  ')])]);
    expect(summary(list)).toEqual(['pasta 100 g']);
  });

  it('keeps the same key whatever else is on the menu, so ticks survive', () => {
    const alone = buildGroceryList([dish(4, 4, [line(500, 'g', 'jitomates')])]);
    const withSingular = buildGroceryList([
      dish(4, 4, [line(500, 'g', 'jitomates')]),
      dish(4, 4, [line(2, null, 'jitomate')]),
    ]);
    expect(withSingular.map((entry) => entry.key)).toContain(alone[0]?.key);
  });

  it('keeps the same key when amounts change, so ticks survive', () => {
    const before = buildGroceryList([dish(4, 4, [line(500, 'g', 'pasta')])]);
    const after = buildGroceryList([
      dish(4, 12, [line(500, 'g', 'pasta')]),
      dish(4, 4, [line(100, 'g', 'pastas')]),
    ]);
    expect(after[0]?.key).toBe(before[0]?.key);
  });
});

describe('isStillTicked', () => {
  const tick = { checked: true, totalQuantity: 1, unit: 'kg' as const };

  it('is false when the item was never ticked or was unticked', () => {
    expect(isStillTicked({ quantity: 1, unit: 'kg' }, undefined)).toBe(false);
    expect(isStillTicked({ quantity: 1, unit: 'kg' }, { ...tick, checked: false })).toBe(false);
  });

  it('stays ticked while the total is the same or smaller, in any readable unit', () => {
    expect(isStillTicked({ quantity: 1, unit: 'kg' }, tick)).toBe(true);
    expect(isStillTicked({ quantity: 750, unit: 'g' }, tick)).toBe(true);
    expect(isStillTicked({ quantity: 1000, unit: 'g' }, tick)).toBe(true);
  });

  it('unticks when the menu now needs more', () => {
    expect(isStillTicked({ quantity: 1.25, unit: 'kg' }, tick)).toBe(false);
  });

  it('keeps "al gusto" items ticked, and unticks one that now has an amount', () => {
    const noAmount = { checked: true, totalQuantity: null, unit: null };
    expect(isStillTicked({ quantity: null, unit: null }, noAmount)).toBe(true);
    expect(isStillTicked({ quantity: 2, unit: null }, noAmount)).toBe(false);
  });
});

describe('groupBySection', () => {
  it('groups items in section order and leaves out empty sections', () => {
    const items = [
      { name: 'pan', section: 'bakery' as const },
      { name: 'ajo', section: 'produce' as const },
      { name: 'bolillo', section: 'bakery' as const },
    ];
    expect(groupBySection(items)).toEqual([
      { section: 'produce', items: [items[1]] },
      { section: 'bakery', items: [items[0], items[2]] },
    ]);
  });
});
