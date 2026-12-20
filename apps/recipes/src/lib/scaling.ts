import type { IngredientLine } from '@/store/recipes';

import type { UnitCode } from '@apps/shared';

export type Amount = Readonly<{
  quantity: number;
  unit: UnitCode | null;
}>;

function isPositive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

/** How much to multiply a recipe by: chosen servings ÷ base servings. */
export function scaleFactor(baseServings: number, servings: number): number {
  if (!isPositive(baseServings) || !isPositive(servings)) {
    throw new Error('Servings must be positive numbers');
  }
  return servings / baseServings;
}

/** Metric units that convert into a bigger one at 1000 (g → kg, ml → l). */
const METRIC: Readonly<Partial<Record<UnitCode, { small: UnitCode; big: UnitCode }>>> = {
  g: { small: 'g', big: 'kg' },
  kg: { small: 'g', big: 'kg' },
  ml: { small: 'ml', big: 'l' },
  l: { small: 'ml', big: 'l' },
};

/**
 * Shows metric amounts in the most readable unit: 1000 g or more as kg,
 * less than 1 kg as g (the same for ml and l). Other units stay as they are,
 * so tazas and cucharadas are kept.
 */
export function readableUnit({ quantity, unit }: Amount): Amount {
  const family = unit === null ? undefined : METRIC[unit];
  if (family === undefined) {
    return { quantity, unit };
  }
  const inSmall = unit === family.big ? quantity * 1000 : quantity;
  return inSmall >= 1000
    ? { quantity: inSmall / 1000, unit: family.big }
    : { quantity: inSmall, unit: family.small };
}

function roundTo(value: number, step: number): number {
  return Math.round(value / step) * step;
}

/**
 * Rounds to a sensible step for the unit, never down to zero:
 * - g and ml: whole units below 10, then steps of 5.
 * - kg and l: steps of 0.05 (50 g or 50 ml).
 * - tazas, cucharadas and cucharaditas: quarters.
 * - pieces, cloves, sticks, slices, cans and lines with no unit (e.g. eggs): halves.
 * - pinches: whole.
 */
export function roundAmount({ quantity, unit }: Amount): Amount {
  if (!Number.isFinite(quantity)) {
    throw new Error('Quantity must be a finite number');
  }
  if (quantity <= 0) {
    return { quantity: 0, unit };
  }
  let step: number;
  switch (unit) {
    case 'g':
    case 'ml':
      step = quantity < 10 ? 1 : 5;
      break;
    case 'kg':
    case 'l':
      step = 0.05;
      break;
    case 'cup':
    case 'tbsp':
    case 'tsp':
      step = 0.25;
      break;
    case 'pinch':
      step = 1;
      break;
    default:
      step = 0.5;
  }
  // Avoid float noise such as 1.2000000000000002.
  const rounded = Number(roundTo(quantity, step).toFixed(2));
  return { quantity: rounded > 0 ? rounded : step, unit };
}

/**
 * Scales one ingredient line by a factor. Lines that don't scale ("sal al
 * gusto") or have no quantity come back unchanged.
 */
export function scaleLine(line: IngredientLine, factor: number): IngredientLine {
  if (!line.scalable || line.quantity === null) {
    return line;
  }
  // Round, then pick the readable unit and round again in it, so 999.6 g
  // becomes 1 kg rather than 1000 g.
  const rounded = roundAmount(readableUnit({ quantity: line.quantity * factor, unit: line.unit }));
  const scaled = roundAmount(readableUnit(rounded));
  return { ...line, ...scaled };
}

/** Scales every line of a recipe from its base servings to the chosen servings. */
export function scaleIngredients(
  lines: readonly IngredientLine[],
  baseServings: number,
  servings: number,
): readonly IngredientLine[] {
  const factor = scaleFactor(baseServings, servings);
  return lines.map((line) => scaleLine(line, factor));
}
