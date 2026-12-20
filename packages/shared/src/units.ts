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
