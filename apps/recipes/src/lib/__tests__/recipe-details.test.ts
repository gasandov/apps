import { recipeDetails, recipeSubtitle, recipeTimeLabel } from '../recipe-details';

describe('recipeDetails', () => {
  it('joins cuisine, course and total time', () => {
    expect(
      recipeDetails({
        cuisine: 'Mexicana',
        course: 'Guarnición',
        prepMinutes: 10,
        cookMinutes: 25,
      }),
    ).toBe('Mexicana · Guarnición · 35 min');
  });

  it('leaves out empty parts', () => {
    expect(
      recipeDetails({ cuisine: '', course: 'Postre', prepMinutes: null, cookMinutes: null }),
    ).toBe('Postre');
    expect(recipeDetails({ cuisine: '', course: '', prepMinutes: 0, cookMinutes: 0 })).toBe('');
  });
});

describe('recipeSubtitle and recipeTimeLabel', () => {
  const recipe = { cuisine: 'Mexicana', course: 'Postre', prepMinutes: 15, cookMinutes: 30 };

  it('splits the summary into its two lines', () => {
    expect(recipeSubtitle(recipe)).toBe('Mexicana · Postre');
    expect(recipeTimeLabel(recipe)).toBe('45 min');
  });

  it('returns empty strings when there is nothing to show', () => {
    const empty = { cuisine: '', course: '', prepMinutes: null, cookMinutes: null };
    expect(recipeSubtitle(empty)).toBe('');
    expect(recipeTimeLabel(empty)).toBe('');
  });
});
