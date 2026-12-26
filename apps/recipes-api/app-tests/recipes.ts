import type { AppStore } from '@/store/create-store';
import { addRecipe, type RecipeInput } from '@/store/recipes';

export function recipe(overrides: Partial<RecipeInput> = {}): RecipeInput {
  return {
    title: 'Pasta con jitomate',
    baseServings: 4,
    ingredients: [
      { quantity: 500, unit: 'g', ingredientName: 'pasta', note: '', scalable: true },
      { quantity: null, unit: null, ingredientName: 'sal', note: 'al gusto', scalable: false },
    ],
    steps: ['Cuece la pasta.', 'Sirve.'],
    ...overrides,
  };
}

const TEXT = 'Sofríe la cebolla "a fuego medio" hasta que esté dorada, sin dejar de mover. ';

/** A recipe with 12 ingredients and 8 steps, some 8,000 characters in a message. */
export const fullRecipe = (title: string) =>
  recipe({
    title,
    notes: TEXT,
    ingredients: Array.from({ length: 12 }, (_, line) => ({
      quantity: 500,
      unit: 'g',
      ingredientName: `jitomate ${line}`,
      note: 'picado',
      scalable: true,
    })),
    steps: Array.from({ length: 8 }, () => TEXT.repeat(2)),
  });

export const fillWith =
  (count: number, make: (title: string) => RecipeInput) => (store: AppStore) =>
    store.transaction(() => {
      for (let index = 0; index < count; index++) {
        addRecipe(store, make(`Receta ${index}`));
      }
    });
