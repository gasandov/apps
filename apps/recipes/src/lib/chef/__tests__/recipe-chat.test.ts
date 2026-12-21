import type { Recipe } from '@/store/recipes';

import { MAX_LINE_LENGTH, MAX_RECIPE_LINES, toChatRecipe } from '../recipe-chat';

const recipe: Recipe = {
  id: 'r1',
  title: 'Sopa de lentejas',
  notes: '',
  description: '',
  cuisine: '',
  course: '',
  baseServings: 2,
  prepMinutes: null,
  cookMinutes: null,
  photoUri: '',
  sourceUrl: '',
  sourceType: 'manual',
  ingredients: [
    { quantity: 200, unit: 'g', ingredientName: 'lentejas', note: 'lavadas', scalable: true },
    { quantity: null, unit: null, ingredientName: 'sal', note: '', scalable: false },
  ],
  steps: ['Hervir.', '  '],
  createdAt: 0,
  updatedAt: 0,
};

describe('toChatRecipe', () => {
  it('sends the recipe scaled to the servings shown, with notes', () => {
    const result = toChatRecipe(recipe, 4);
    expect(result.servings).toBe(4);
    expect(result.ingredients[0]).toContain('400');
    expect(result.ingredients[0]).toContain('(lavadas)');
    expect(result.ingredients[1]).toBe('sal');
  });

  it('drops blank steps and cuts to the API limits', () => {
    const long: Recipe = {
      ...recipe,
      steps: Array.from({ length: MAX_RECIPE_LINES + 5 }, () => 'x'.repeat(MAX_LINE_LENGTH + 10)),
    };
    expect(toChatRecipe(recipe, 2).steps).toEqual(['Hervir.']);
    const cut = toChatRecipe(long, 2).steps;
    expect(cut).toHaveLength(MAX_RECIPE_LINES);
    expect(cut[0]).toHaveLength(MAX_LINE_LENGTH);
  });
});
