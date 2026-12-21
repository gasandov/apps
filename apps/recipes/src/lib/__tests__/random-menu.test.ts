import type { MenuRecipe } from '../chef/types';
import { mainDishes, planRandomMenu } from '../random-menu';

function recipe(id: string, course: string): MenuRecipe {
  return { id, title: id, cuisine: '', course, servings: 4, ingredients: [] };
}

const recipes = [
  recipe('tacos', 'Plato fuerte'),
  recipe('mole', ''),
  recipe('pasta', 'Platillo principal'),
  recipe('flan', 'Postre'),
  recipe('agua', 'Bebida'),
  recipe('arroz', 'Guarnición'),
  recipe('sopa', 'Sopa'),
];

describe('planRandomMenu', () => {
  it('only uses main dishes', () => {
    expect(mainDishes(recipes).map((r) => r.id)).toEqual(['tacos', 'mole', 'pasta']);
    const items = planRandomMenu(recipes, { meals: ['lunch'], servings: 4 });
    for (const item of items) {
      expect(['tacos', 'mole', 'pasta']).toContain(item.recipeId);
    }
  });

  it('fills every chosen meal of the 7 days', () => {
    const items = planRandomMenu(recipes, { meals: ['breakfast', 'lunch'], servings: 2 });
    expect(items).toHaveLength(14);
    expect(items.every((item) => item.servings === 2)).toBe(true);
  });

  it('does not repeat until every main was used, nor twice in a row', () => {
    const items = planRandomMenu(recipes, { meals: ['lunch'], servings: 4 });
    expect(new Set(items.slice(0, 3).map((i) => i.recipeId)).size).toBe(3);
    for (let i = 1; i < items.length; i++) {
      expect(items[i].recipeId).not.toBe(items[i - 1].recipeId);
    }
  });

  it('returns nothing without main dishes', () => {
    expect(planRandomMenu([recipe('flan', 'Postre')], { meals: ['lunch'], servings: 4 })).toEqual(
      [],
    );
  });

  it('repeats the only main when there is just one', () => {
    const items = planRandomMenu([recipe('tacos', '')], { meals: ['lunch'], servings: 4 });
    expect(items).toHaveLength(7);
  });
});
