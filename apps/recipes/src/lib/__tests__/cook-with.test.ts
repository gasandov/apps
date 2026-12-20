import {
  parseIngredientInput,
  parseStaples,
  serializeStaples,
  rankRecipes,
  suggestIngredients,
  type CookableRecipe,
} from '../cook-with';

const recipes: CookableRecipe[] = [
  {
    id: 'a',
    title: 'Huevos rancheros',
    ingredientNames: ['Huevo', 'Jitomate', 'Tortilla', 'Chile'],
  },
  { id: 'b', title: 'Omelette', ingredientNames: ['Huevo', 'Queso'] },
  { id: 'c', title: 'Sopa', ingredientNames: ['Cebolla', 'Caldo'] },
];

describe('parseIngredientInput', () => {
  it('splits on commas and drops blanks and duplicates', () => {
    expect(parseIngredientInput('huevo, Jitomate,, HUEVO ;queso')).toEqual([
      'huevo',
      'Jitomate',
      'queso',
    ]);
  });

  it('skips names already chosen, ignoring accents', () => {
    expect(parseIngredientInput('Jitómate, ajo', ['jitomate'])).toEqual(['ajo']);
  });
});

describe('rankRecipes', () => {
  it('ranks by fewest missing ingredients and leaves out recipes with no match', () => {
    const result = rankRecipes(recipes, ['huevo', 'queso']);
    expect(result.map((match) => match.id)).toEqual(['b', 'a']);
    expect(result[0]?.missing).toEqual([]);
    expect(result[1]?.missing).toEqual(['Jitomate', 'Tortilla', 'Chile']);
  });

  it('matches a shorter name inside a longer one', () => {
    const result = rankRecipes(recipes, ['tomate']);
    expect(result.map((match) => match.id)).toEqual(['a']);
  });

  it('breaks ties by more ingredients had, then title', () => {
    const result = rankRecipes(
      [
        { id: 'x', title: 'Zeta', ingredientNames: ['sal', 'ajo'] },
        { id: 'y', title: 'Alfa', ingredientNames: ['sal', 'ajo'] },
      ],
      ['sal'],
    );
    expect(result.map((match) => match.id)).toEqual(['y', 'x']);
  });

  it('returns nothing when nothing is available', () => {
    expect(rankRecipes(recipes, [])).toEqual([]);
  });
});

describe('pantry staples', () => {
  const withSalt: CookableRecipe[] = [
    { id: 'p', title: 'Pasta', ingredientNames: ['Pasta', 'Sal', 'Agua'] },
    { id: 'q', title: 'Sal en grano', ingredientNames: ['Sal', 'Agua'] },
  ];

  it('ignores staples as missing ingredients', () => {
    const [match] = rankRecipes(withSalt, ['pasta'], ['sal', 'agua']);
    expect(match?.missing).toEqual([]);
    expect(match?.have).toEqual(['Pasta']);
  });

  it('does not match a recipe through a staple alone', () => {
    expect(rankRecipes(withSalt, ['sal'], ['sal', 'agua'])).toEqual([]);
  });

  it('round-trips the stored list', () => {
    expect(parseStaples(serializeStaples(['sal', 'aceite de oliva']))).toEqual([
      'sal',
      'aceite de oliva',
    ]);
  });
});

describe('suggestIngredients', () => {
  it('suggests saved ingredient names that contain the text, not chosen yet', () => {
    expect(suggestIngredients(recipes, 'ue', ['Queso'])).toEqual(['Huevo']);
  });

  it('suggests nothing for empty text', () => {
    expect(suggestIngredients(recipes, '  ', [])).toEqual([]);
  });
});
