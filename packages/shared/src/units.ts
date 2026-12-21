/** Keeps the literal types of a list of codes without a type assertion. */
function codes<const T extends readonly [string, ...string[]]>(values: T): T {
  return values;
}

/**
 * Units a recipe line or grocery item can use (decision 0012). Data stores
 * these codes; the Spanish singular and plural labels live in `es.units`.
 * A line with no unit (e.g. "2 huevos" or "sal al gusto") stores null.
 */
export const UNIT_CODES = codes([
  'g',
  'kg',
  'ml',
  'l',
  'cup',
  'tbsp',
  'tsp',
  'piece',
  'clove',
  'stick',
  'slice',
  'can',
  'pinch',
]);

export type UnitCode = (typeof UNIT_CODES)[number];

/** Narrows a string (for example a model reply) to a unit code. */
export function isUnitCode(value: string): value is UnitCode {
  return UNIT_CODES.some((code) => code === value);
}

/** Spanish and English spellings a model or a post may use instead of the code. */
const UNIT_ALIASES: Readonly<Record<string, UnitCode>> = {
  gr: 'g',
  gramo: 'g',
  gramos: 'g',
  kilo: 'kg',
  kilos: 'kg',
  kilogramo: 'kg',
  kilogramos: 'kg',
  mililitro: 'ml',
  mililitros: 'ml',
  litro: 'l',
  litros: 'l',
  lt: 'l',
  taza: 'cup',
  tazas: 'cup',
  cups: 'cup',
  cda: 'tbsp',
  cdas: 'tbsp',
  cucharada: 'tbsp',
  cucharadas: 'tbsp',
  tbsps: 'tbsp',
  cdita: 'tsp',
  cditas: 'tsp',
  cucharadita: 'tsp',
  cucharaditas: 'tsp',
  tsps: 'tsp',
  pieza: 'piece',
  piezas: 'piece',
  pieces: 'piece',
  diente: 'clove',
  dientes: 'clove',
  cloves: 'clove',
  barra: 'stick',
  barras: 'stick',
  rajas: 'stick',
  raja: 'stick',
  sticks: 'stick',
  rebanada: 'slice',
  rebanadas: 'slice',
  rodaja: 'slice',
  rodajas: 'slice',
  slices: 'slice',
  lata: 'can',
  latas: 'can',
  cans: 'can',
  pizca: 'pinch',
  pizcas: 'pinch',
};

/** The unit code for a code or a known spelling ("tazas", "cdita"), or null. */
export function unitCodeFromText(value: string): UnitCode | null {
  const text = value.trim().toLowerCase().replace(/\.$/, '');
  if (isUnitCode(text)) return text;
  return UNIT_ALIASES[text] ?? null;
}
