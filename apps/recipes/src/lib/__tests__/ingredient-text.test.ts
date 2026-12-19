import type { IngredientLine } from '@/store/recipes';

import { ingredientParts, ingredientText } from '../ingredient-text';

function line(overrides: Partial<IngredientLine>): IngredientLine {
  return { quantity: 1, unit: null, ingredientName: 'x', note: '', scalable: true, ...overrides };
}

describe('ingredientText', () => {
  it.each<[Partial<IngredientLine>, string]>([
    [{ quantity: 500, unit: 'g', ingredientName: 'pasta corta' }, '500 g de pasta corta'],
    [{ quantity: 2, unit: 'clove', ingredientName: 'ajo' }, '2 dientes de ajo'],
    [{ quantity: 1, unit: 'cup', ingredientName: 'arroz' }, '1 taza de arroz'],
    [{ quantity: 2, unit: null, ingredientName: 'huevos' }, '2 huevos'],
    [{ quantity: null, unit: null, ingredientName: 'sal', scalable: false }, 'sal'],
    [{ quantity: 0.5, unit: 'cup', ingredientName: 'leche' }, '½ taza de leche'],
    [{ quantity: 0, unit: 'g', ingredientName: 'azúcar' }, '0 g de azúcar'],
  ])('%o is shown as %s', (overrides, expected) => {
    expect(ingredientText(line(overrides))).toBe(expected);
  });
});

describe('ingredientParts', () => {
  it('splits the amount from the name', () => {
    expect(
      ingredientParts(line({ quantity: 500, unit: 'g', ingredientName: 'pasta corta' })),
    ).toEqual({
      amount: '500 g',
      name: 'pasta corta',
    });
  });

  it('has no amount for an ingredient without a quantity', () => {
    expect(
      ingredientParts(line({ quantity: null, unit: null, ingredientName: 'sal', scalable: false })),
    ).toEqual({ amount: '', name: 'sal' });
  });
});
