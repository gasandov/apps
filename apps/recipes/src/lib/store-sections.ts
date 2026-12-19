import { normalizeForSearch } from './recipe-search';

/** Keeps the literal types of a list of codes without a type assertion. */
function codes<const T extends readonly [string, ...string[]]>(values: T): T {
  return values;
}

/**
 * Store sections of the grocery list, in the order the list shows them.
 * Data stores these codes; the Spanish labels live in `es.groceryList.sections`.
 */
export const STORE_SECTIONS = codes([
  'produce',
  'meat',
  'dairy',
  'bakery',
  'pantry',
  'spices',
  'frozen',
  'drinks',
  'other',
]);

export type StoreSection = (typeof STORE_SECTIONS)[number];

export function isStoreSection(value: string): value is StoreSection {
  return STORE_SECTIONS.some((section) => section === value);
}

/**
 * Common ingredients by section, written normalized (lowercase, no accents)
 * and singular, as `ingredientKey` writes them; plurals match through it.
 */
const SECTION_WORDS: Readonly<Record<Exclude<StoreSection, 'other'>, readonly string[]>> = {
  produce: [
    'aguacate',
    'ajo',
    'albahaca',
    'apio',
    'betabel',
    'brocoli',
    'calabacita',
    'calabaza',
    'cebolla',
    'cebollin',
    'champinon',
    'chayote',
    'chile',
    'cilantro',
    'col',
    'coliflor',
    'durazno',
    'ejote',
    'elote',
    'epazote',
    'espinaca',
    'fresa',
    'guayaba',
    'hierbabuena',
    'hongo',
    'jengibre',
    'jitomate',
    'jicama',
    'lechuga',
    'lima',
    'limon',
    'mango',
    'manzana',
    'melon',
    'menta',
    'naranja',
    'nopal',
    'papa',
    'papaya',
    'pepino',
    'pera',
    'perejil',
    'pimiento',
    'pina',
    'platano',
    'poro',
    'rabano',
    'romero',
    'sandia',
    'tomate',
    'tomatillo',
    'toronja',
    'uva',
    'zanahoria',
  ],
  meat: [
    'atun fresco',
    'bistec',
    'camaron',
    'carne',
    'cerdo',
    'chorizo',
    'chuleta',
    'costilla',
    'filete',
    'jamon',
    'lomo',
    'muslo',
    'pechuga',
    'pescado',
    'pierna',
    'pollo',
    'res',
    'salchicha',
    'salmon',
    'tocino',
  ],
  dairy: [
    'crema',
    'huevo',
    'leche',
    'mantequilla',
    'media crema',
    'queso',
    'requeson',
    'yogur',
    'yogurt',
  ],
  bakery: ['bolillo', 'pan', 'pan molido', 'telera', 'tortilla', 'tostada'],
  pantry: [
    'aceite',
    'aceituna',
    'alcaparra',
    'arroz',
    'atun',
    'avena',
    'azucar',
    'caldo',
    'chocolate',
    'consome',
    'elote en lata',
    'fecula',
    'frijol',
    'garbanzo',
    'gelatina',
    'harina',
    'lenteja',
    'maicena',
    'mayonesa',
    'miel',
    'mostaza',
    'nuez',
    'pasta',
    'polvo para hornear',
    'pure de tomate',
    'salsa',
    'spaghetti',
    'vainilla',
    'vinagre',
  ],
  spices: [
    'chile en polvo',
    'chile seco',
    'clavo',
    'comino',
    'consome en polvo',
    'curry',
    'hoja de laurel',
    'laurel',
    'oregano',
    'paprika',
    'pimienta',
    'sal',
    'tomillo',
  ],
  frozen: ['congelado', 'helado'],
  drinks: ['agua', 'cafe', 'cerveza', 'jugo', 'refresco', 'te', 'vino'],
};

const SECTION_BY_WORD: ReadonlyMap<string, StoreSection> = new Map(
  Object.entries(SECTION_WORDS).flatMap(([section, words]) =>
    isStoreSection(section) ? words.map((word): [string, StoreSection] => [word, section]) : [],
  ),
);

/** Single words of the built-in list, to tell "limones" (limón) from "chiles" (chile). */
const KNOWN_WORDS: ReadonlySet<string> = new Set(
  [...SECTION_BY_WORD.keys()].filter((word) => !word.includes(' ')),
);

/**
 * A word's singular form, by Spanish plural rules: "jitomates" → jitomate,
 * "limones" → limon, "nueces" → nuez. Known ingredients settle the doubtful
 * cases ("chiles" → chile but "frijoles" → frijol). Words of three letters
 * or fewer ("res", "sal") are kept as they are.
 */
function singularWord(word: string): string {
  if (word.length <= 3 || !word.endsWith('s')) {
    return word;
  }
  const withoutS = word.slice(0, -1);
  const withoutEs = word.slice(0, -2);
  if (word.endsWith('es')) {
    if (KNOWN_WORDS.has(withoutEs)) {
      return withoutEs;
    }
    if (withoutEs.endsWith('c')) {
      return `${withoutEs.slice(0, -1)}z`;
    }
  }
  if (KNOWN_WORDS.has(withoutS)) {
    return withoutS;
  }
  return word.endsWith('es') && /[lnr]$/.test(withoutEs) ? withoutEs : withoutS;
}

/**
 * The key that tells ingredients apart: lowercase, no accents, single
 * spaces, each word in singular. "Chiles  Poblanos" and "chile poblano" share
 * the key "chile poblano". The grocery list merges lines and keeps ticks by
 * it, and sections the user picks are saved under it.
 */
export function ingredientKey(name: string): string {
  return normalizeForSearch(name).split(/\s+/).filter(Boolean).map(singularWord).join(' ');
}

/**
 * The store section an ingredient is usually found in. A section the user
 * chose for it wins (`chosen`, keyed by `ingredientKey`); then the whole name
 * is looked up ("hojas de laurel"); then its first word, which names the
 * ingredient in Spanish ("caldo de pollo" → caldo, "chiles poblanos" → chile).
 * Anything else goes to Otros.
 */
export function sectionForIngredient(
  name: string,
  chosen: ReadonlyMap<string, StoreSection> = new Map(),
): StoreSection {
  const key = ingredientKey(name);
  const firstWord = key.split(' ')[0] ?? '';
  return chosen.get(key) ?? SECTION_BY_WORD.get(key) ?? SECTION_BY_WORD.get(firstWord) ?? 'other';
}
