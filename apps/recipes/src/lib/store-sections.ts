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
 * and singular. Plurals are found by dropping a final "s" or "es".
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

/** The same text with a final "s" or "es" dropped, most likely singular first. */
function singularForms(word: string): string[] {
  const forms = [word];
  if (word.endsWith('es')) {
    forms.push(word.slice(0, -2));
  }
  if (word.endsWith('s')) {
    forms.push(word.slice(0, -1));
  }
  return forms;
}

function lookUp(text: string): StoreSection | undefined {
  for (const form of singularForms(text)) {
    const section = SECTION_BY_WORD.get(form);
    if (section !== undefined) {
      return section;
    }
  }
  return undefined;
}

/**
 * The store section an ingredient is usually found in. A section the user
 * chose for it wins (`chosen`, keyed by normalized name); then the whole name
 * is looked up ("hoja de laurel"); then its first word, which names the
 * ingredient in Spanish ("caldo de pollo" → caldo, "chiles poblanos" → chile).
 * Anything else goes to Otros.
 */
export function sectionForIngredient(
  name: string,
  chosen: ReadonlyMap<string, StoreSection> = new Map(),
): StoreSection {
  const text = normalizeForSearch(name).replaceAll(/\s+/g, ' ');
  const firstWord = text.split(' ')[0] ?? '';
  return chosen.get(text) ?? lookUp(text) ?? lookUp(firstWord) ?? 'other';
}
