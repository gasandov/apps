import type { RecipeInput } from '@/store/recipes';

export type SampleRecipe = RecipeInput &
  Readonly<{
    /** Its ids are made from this, so it must never change, nor be used again for another sample. */
    key: string;
    /** For the list order, newest first. Tiny, so samples count as older than any real recipe. */
    createdAt: number;
  }>;

/**
 * Goes up by one whenever anything in `sampleRecipes` changes, so that devices
 * with the old and the new text agree on the new one. Without it they would
 * never look the same after syncing.
 */
export const SAMPLES_REVISION = 1;

/**
 * Sample recipes added on first launch so the app isn't empty.
 * User-facing content, so it is written in Mexican Spanish.
 */
export const sampleRecipes: SampleRecipe[] = [
  {
    key: 'tomato-pasta',
    createdAt: 3,
    title: 'Pasta con jitomate',
    description: 'Pasta sencilla con salsa de jitomate fresco, ajo y albahaca.',
    cuisine: 'Italiana',
    course: 'Plato fuerte',
    baseServings: 4,
    prepMinutes: 10,
    cookMinutes: 20,
    ingredients: [
      { quantity: 500, unit: 'g', ingredientName: 'pasta corta', note: '', scalable: true },
      { quantity: 6, unit: 'piece', ingredientName: 'jitomate', note: 'maduro', scalable: true },
      { quantity: 2, unit: 'clove', ingredientName: 'ajo', note: 'picado', scalable: true },
      {
        quantity: 3,
        unit: 'tbsp',
        ingredientName: 'aceite de oliva',
        note: '',
        scalable: true,
      },
      { quantity: null, unit: null, ingredientName: 'sal', note: 'al gusto', scalable: false },
      { quantity: null, unit: null, ingredientName: 'albahaca', note: 'al gusto', scalable: false },
    ],
    steps: [
      'Cuece la pasta en agua con sal hasta que esté al dente.',
      'Pica los jitomates y sofríe el ajo en el aceite de oliva.',
      'Agrega los jitomates y cocina 10 minutos a fuego medio.',
      'Mezcla la pasta con la salsa y sirve con albahaca.',
    ],
  },
  {
    key: 'red-rice',
    createdAt: 2,
    title: 'Arroz rojo',
    description: 'Arroz a la mexicana para acompañar cualquier comida.',
    cuisine: 'Mexicana',
    course: 'Guarnición',
    baseServings: 4,
    prepMinutes: 10,
    cookMinutes: 25,
    ingredients: [
      { quantity: 1, unit: 'cup', ingredientName: 'arroz', note: '', scalable: true },
      { quantity: 2, unit: 'piece', ingredientName: 'jitomate', note: '', scalable: true },
      { quantity: 0.25, unit: 'piece', ingredientName: 'cebolla', note: '', scalable: true },
      { quantity: 1, unit: 'clove', ingredientName: 'ajo', note: '', scalable: true },
      { quantity: 2, unit: 'cup', ingredientName: 'caldo de pollo', note: '', scalable: true },
      { quantity: 2, unit: 'tbsp', ingredientName: 'aceite', note: '', scalable: true },
      { quantity: null, unit: null, ingredientName: 'sal', note: 'al gusto', scalable: false },
    ],
    steps: [
      'Licúa los jitomates con la cebolla, el ajo y el caldo.',
      'Fríe el arroz en el aceite hasta que esté dorado.',
      'Vierte lo licuado, sazona con sal y deja hervir.',
      'Tapa y cocina a fuego bajo 20 minutos, hasta que se seque.',
    ],
  },
  {
    key: 'rice-pudding',
    createdAt: 1,
    title: 'Arroz con leche',
    description: 'Postre tradicional con canela.',
    cuisine: 'Mexicana',
    course: 'Postre',
    baseServings: 6,
    prepMinutes: 5,
    cookMinutes: 40,
    ingredients: [
      { quantity: 1, unit: 'cup', ingredientName: 'arroz', note: '', scalable: true },
      { quantity: 1, unit: 'l', ingredientName: 'leche', note: '', scalable: true },
      { quantity: 2, unit: 'cup', ingredientName: 'agua', note: '', scalable: true },
      { quantity: 150, unit: 'g', ingredientName: 'azúcar', note: '', scalable: true },
      { quantity: 1, unit: 'stick', ingredientName: 'canela', note: '', scalable: true },
    ],
    steps: [
      'Cuece el arroz en el agua con la canela hasta que absorba el agua.',
      'Agrega la leche y el azúcar y cocina a fuego bajo, moviendo con frecuencia.',
      'Retira del fuego cuando espese y sirve tibio o frío.',
    ],
  },
];
