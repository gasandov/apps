import { es } from '@/i18n/es';
import type { IngredientLine, Recipe } from '@/store/recipes';

import {
  draftChanged,
  draftFromRecipe,
  emptyDraft,
  emptyIngredient,
  ingredientSummary,
  keepSavedFields,
  parseDraft,
  type RecipeDraft,
} from '../recipe-draft';

function draft(changes: Partial<RecipeDraft> = {}): RecipeDraft {
  return {
    ...emptyDraft(),
    title: 'Sopa de fideo',
    ingredients: [{ ...emptyIngredient, quantity: '200', unit: 'g', name: 'fideo' }],
    steps: ['Dorar el fideo.'],
    ...changes,
  };
}

describe('emptyDraft', () => {
  it('starts with 4 servings, one ingredient row and one step', () => {
    const value = emptyDraft();
    expect(value.baseServings).toBe('4');
    expect(value.ingredients).toEqual([emptyIngredient]);
    expect(value.steps).toEqual(['']);
  });
});

describe('parseDraft', () => {
  it('turns a valid draft into a recipe input, trimming text', () => {
    const result = parseDraft(
      draft({
        title: '  Sopa de fideo ',
        cuisine: ' Mexicana ',
        prepMinutes: '10',
        cookMinutes: '',
        sourceUrl: 'https://example.com/sopa',
        ingredients: [
          {
            ...emptyIngredient,
            quantity: '1 1/2',
            unit: 'cup',
            name: ' caldo ',
            note: ' caliente ',
          },
          { ...emptyIngredient, name: 'sal', toTaste: true, quantity: '3' },
        ],
        steps: [' Dorar el fideo. ', '  ', 'Agregar el caldo.'],
      }),
    );
    expect(result).toEqual({
      ok: true,
      input: {
        title: 'Sopa de fideo',
        description: '',
        notes: '',
        cuisine: 'Mexicana',
        course: '',
        baseServings: 4,
        prepMinutes: 10,
        cookMinutes: null,
        sourceUrl: 'https://example.com/sopa',
        photoUri: '',
        ingredients: [
          { quantity: 1.5, unit: 'cup', ingredientName: 'caldo', note: 'caliente', scalable: true },
          { quantity: null, unit: null, ingredientName: 'sal', note: '', scalable: false },
        ],
        steps: ['Dorar el fideo.', 'Agregar el caldo.'],
      },
    });
  });

  it('leaves out blank ingredient rows', () => {
    const result = parseDraft(
      draft({
        ingredients: [
          emptyIngredient,
          { ...emptyIngredient, quantity: '2', unit: 'piece', name: 'huevos' },
          { ...emptyIngredient, unit: 'g' },
        ],
      }),
    );
    expect(result.ok && result.input.ingredients).toEqual([
      { quantity: 2, unit: 'piece', ingredientName: 'huevos', note: '', scalable: true },
    ]);
  });

  it('reports each invalid field in Spanish', () => {
    const result = parseDraft(
      draft({
        title: '  ',
        baseServings: '0',
        prepMinutes: '1.5',
        cookMinutes: 'mucho',
        sourceUrl: 'example.com',
      }),
    );
    expect(result).toEqual({
      ok: false,
      errors: {
        fields: {
          title: es.recipeForm.errors.title,
          baseServings: es.recipeForm.errors.baseServings,
          prepMinutes: es.recipeForm.errors.minutes,
          cookMinutes: es.recipeForm.errors.minutes,
          sourceUrl: es.recipeForm.errors.sourceUrl,
        },
        ingredients: {},
      },
    });
  });

  it.each(['', '100', '2.5', '8/2', 'cuatro'])('rejects "%s" servings', (baseServings) => {
    const result = parseDraft(draft({ baseServings }));
    expect(!result.ok && result.errors.fields.baseServings).toBe(es.recipeForm.errors.baseServings);
  });

  it('accepts 1 and 99 servings', () => {
    expect(parseDraft(draft({ baseServings: '1' })).ok).toBe(true);
    expect(parseDraft(draft({ baseServings: '99' })).ok).toBe(true);
  });

  it('asks for a unit or "Al gusto" on a named ingredient without either', () => {
    const result = parseDraft(
      draft({ ingredients: [{ ...emptyIngredient, quantity: '2', name: 'huevos' }] }),
    );
    expect(!result.ok && result.errors.ingredients[0]).toBe(es.recipeForm.errors.ingredientUnit);
  });

  it('reports ingredient errors by row', () => {
    const result = parseDraft(
      draft({
        ingredients: [
          { ...emptyIngredient, quantity: '2', unit: 'piece', name: 'huevos' },
          { ...emptyIngredient, quantity: '2' },
          { ...emptyIngredient, unit: 'cup', name: 'leche' },
        ],
      }),
    );
    expect(result).toEqual({
      ok: false,
      errors: {
        fields: {},
        ingredients: {
          1: es.recipeForm.errors.ingredientName,
          2: es.recipeForm.errors.ingredientQuantity,
        },
      },
    });
  });

  it('allows a recipe with no ingredients or steps yet', () => {
    const result = parseDraft(draft({ ingredients: [emptyIngredient], steps: [''] }));
    expect(result.ok && result.input).toMatchObject({ ingredients: [], steps: [] });
  });
});

describe('draftFromRecipe', () => {
  const recipe: Recipe = {
    id: 'r1',
    title: 'Arroz rojo',
    notes: 'Sirve caliente.',
    description: 'Clásico',
    cuisine: 'Mexicana',
    course: 'Guarnición',
    baseServings: 4,
    prepMinutes: 10,
    cookMinutes: null,
    photoUri: '',
    sourceUrl: '',
    sourceType: 'manual',
    ingredients: [
      { quantity: 1.5, unit: 'cup', ingredientName: 'arroz', note: '', scalable: true },
      { quantity: null, unit: null, ingredientName: 'sal', note: '', scalable: false },
    ],
    steps: ['Lavar el arroz.'],
    createdAt: 1,
    updatedAt: 1,
  };

  it('fills the form with the saved values', () => {
    expect(draftFromRecipe(recipe)).toEqual({
      title: 'Arroz rojo',
      description: 'Clásico',
      notes: 'Sirve caliente.',
      cuisine: 'Mexicana',
      course: 'Guarnición',
      baseServings: '4',
      prepMinutes: '10',
      cookMinutes: '',
      sourceUrl: '',
      photoUri: '',
      ingredients: [
        { quantity: '1 ½', unit: 'cup', name: 'arroz', note: '', toTaste: false },
        { quantity: '', unit: null, name: 'sal', note: '', toTaste: true },
      ],
      steps: ['Lavar el arroz.'],
    });
  });

  it('round-trips through parseDraft', () => {
    const result = parseDraft(draftFromRecipe(recipe));
    expect(result.ok && result.input.ingredients).toEqual(recipe.ingredients);
  });

  it('gives an empty step row when the recipe has no steps', () => {
    expect(draftFromRecipe({ ...recipe, steps: [] }).steps).toEqual(['']);
  });

  it('rejects minutes written as a fraction', () => {
    const result = parseDraft(draft({ prepMinutes: '60/2' }));
    expect(!result.ok && result.errors.fields.prepMinutes).toBe(es.recipeForm.errors.minutes);
  });

  it('opens an amount without a unit as pieces, and leaves no amount unchosen', () => {
    const bare = { note: '', scalable: true, unit: null };
    const rows = draftFromRecipe({
      ...recipe,
      ingredients: [
        { ...bare, quantity: 2, ingredientName: 'huevos' },
        { ...bare, quantity: null, ingredientName: 'perejil' },
      ],
    }).ingredients;
    expect(rows.map((row) => row.unit)).toEqual(['piece', null]);
  });

  it('gives an empty ingredient row when the recipe has no ingredients', () => {
    expect(draftFromRecipe({ ...recipe, ingredients: [] }).ingredients).toEqual([emptyIngredient]);
  });

  it('keeps a line with a quantity that does not scale', () => {
    const fixedLine: IngredientLine = {
      quantity: 1,
      unit: 'piece',
      ingredientName: 'hoja de laurel',
      note: '',
      scalable: false,
    };
    const result = parseDraft(draftFromRecipe({ ...recipe, ingredients: [fixedLine] }));
    expect(result.ok && result.input.ingredients).toEqual([fixedLine]);
  });

  it('keeps quantities that are not quarters without rounding them', () => {
    const third: IngredientLine = {
      quantity: 1 / 3,
      unit: 'cup',
      ingredientName: 'leche',
      note: '',
      scalable: true,
    };
    const result = parseDraft(draftFromRecipe({ ...recipe, ingredients: [third] }));
    expect(result.ok && result.input.ingredients).toEqual([third]);
  });

  it('keeps the saved photo when the form leaves it alone', () => {
    const saved: Recipe = { ...recipe, photoUri: 'file:///arroz.jpg' };
    const result = parseDraft(draftFromRecipe(saved));
    expect(result.ok && result.input.photoUri).toBe('file:///arroz.jpg');
  });

  it('saves a removed or changed photo', () => {
    const saved: Recipe = { ...recipe, photoUri: 'file:///arroz.jpg' };
    const removed = parseDraft({ ...draftFromRecipe(saved), photoUri: '' });
    expect(removed.ok && removed.input.photoUri).toBe('');
    const changed = parseDraft({ ...draftFromRecipe(saved), photoUri: 'file:///nueva.jpg' });
    expect(changed.ok && changed.input.photoUri).toBe('file:///nueva.jpg');
  });

  it('keeps the saved source type when the edit is saved', () => {
    const saved: Recipe = { ...recipe, sourceType: 'instagram' };
    const result = parseDraft(draftFromRecipe(saved));
    if (!result.ok) {
      throw new Error('expected the draft to parse');
    }
    expect(keepSavedFields(result.input, saved)).toEqual({
      ...result.input,
      sourceType: 'instagram',
    });
  });
});

describe('draftChanged', () => {
  it('is false for an equal copy and true after an edit', () => {
    const initial = emptyDraft();
    expect(draftChanged({ ...initial }, initial)).toBe(false);
    expect(draftChanged({ ...initial, steps: ['Hervir'] }, initial)).toBe(true);
  });
});

describe('ingredientSummary', () => {
  it.each([
    [{ quantity: '2', unit: 'cup', name: ' harina ' }, '2 tazas de harina'],
    [{ quantity: '2', name: 'huevos' }, '2 huevos'],
    [{ quantity: '2', unit: 'piece' }, '2 piezas'],
    [{ name: 'sal', toTaste: true }, 'sal (al gusto)'],
    [{ quantity: 'dos', name: 'huevos' }, 'huevos'],
    [{}, ''],
    [{ toTaste: true }, ''],
  ] as const)('%o reads "%s"', (fields, expected) => {
    expect(ingredientSummary({ ...emptyIngredient, ...fields })).toBe(expected);
  });
});
