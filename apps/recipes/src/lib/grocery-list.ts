import type { IngredientLine } from '@/store/recipes';

import { normalizeForSearch } from './recipe-search';
import { readableUnit, roundAmount, type Amount } from './scaling';
import {
  STORE_SECTIONS,
  ingredientKey,
  sectionForIngredient,
  type StoreSection,
} from './store-sections';
import { UNIT_CODES, type UnitCode } from '@apps/shared';

/** One planned dish, with its recipe's base servings and ingredient lines. */
export type GroceryDish = Readonly<{
  servings: number;
  baseServings: number;
  lines: readonly IngredientLine[];
}>;

/** One line of the grocery list built from the menu. */
export type GroceryEntry = Readonly<{
  /** Stable for the same ingredient and kind of unit, so ticks survive menu changes. */
  key: string;
  name: string;
  /** Null for ingredients with no amount, such as "sal al gusto". */
  quantity: number | null;
  unit: UnitCode | null;
  section: StoreSection;
}>;

/**
 * Units that add up together. Grams and kilograms add as grams, millilitres
 * and litres as millilitres; every other unit only adds to itself, so cups
 * and grams of the same ingredient stay on separate lines. An amount with no
 * unit ("2 huevos", from older recipes) counts as pieces; `none` is no amount
 * at all ("al gusto").
 */
type Measure = 'mass' | 'volume' | 'none' | Exclude<UnitCode, 'g' | 'kg' | 'ml' | 'l'>;

function measureOf(quantity: number | null, unit: UnitCode | null): Measure {
  if (quantity === null) {
    return 'none';
  }
  switch (unit) {
    case 'g':
    case 'kg':
      return 'mass';
    case 'ml':
    case 'l':
      return 'volume';
    case null:
      return 'piece';
    default:
      return unit;
  }
}

/** The amount in the smallest unit of its measure: kg as g, l as ml. */
function toBase(quantity: number, unit: UnitCode | null): number {
  return unit === 'kg' || unit === 'l' ? quantity * 1000 : quantity;
}

function baseUnit(measure: Measure): UnitCode | null {
  switch (measure) {
    case 'mass':
      return 'g';
    case 'volume':
      return 'ml';
    case 'none':
      return null;
    default:
      return measure;
  }
}

/**
 * Rounds and picks the readable unit, the same way a scaled recipe line does.
 * Twice, because rounding can cross into the next unit: 997 g rounds to
 * 1000 g, which reads as 1 kg and then rounds in kg steps.
 */
function tidy(amount: Amount): Amount {
  return roundAmount(readableUnit(roundAmount(readableUnit(amount))));
}

/** Whether a name is written in singular, i.e. it reads the same as its key. */
function isSingular(name: string, key: string): boolean {
  return normalizeForSearch(name).replaceAll(/\s+/g, ' ') === key;
}

type Total = { name: string; measure: Measure; base: number };

function compareEntries(a: GroceryEntry, b: GroceryEntry): number {
  return (
    STORE_SECTIONS.indexOf(a.section) - STORE_SECTIONS.indexOf(b.section) ||
    a.name.localeCompare(b.name, 'es') ||
    UNIT_CODES.indexOf(a.unit ?? UNIT_CODES[0]) - UNIT_CODES.indexOf(b.unit ?? UNIT_CODES[0]) ||
    a.key.localeCompare(b.key)
  );
}

/**
 * Builds the week's grocery list from its dishes:
 * - each dish's lines are scaled from the recipe's base servings to the dish's servings;
 * - lines that don't scale keep their amount, once per dish;
 * - the same ingredient (same `ingredientKey`: ignoring case, accents and plurals) adds up when its
 *   units are compatible, and gets one line per kind of unit when they aren't;
 * - an ingredient with no amount ("sal al gusto") is listed once, and only
 *   when no dish gives it an amount;
 * - totals are rounded per unit and shown in the readable unit (1.25 kg, not 1250 g);
 * - lines come sorted by store section, then name.
 *
 * `chosenSections` holds sections the user picked for ingredients, keyed by
 * `ingredientKey`; other ingredients get their usual section.
 */
export function buildGroceryList(
  dishes: readonly GroceryDish[],
  chosenSections: ReadonlyMap<string, StoreSection> = new Map(),
): GroceryEntry[] {
  const lines = dishes.flatMap((dish) => {
    const factor =
      dish.baseServings > 0 && dish.servings > 0 ? dish.servings / dish.baseServings : 1;
    return dish.lines
      .filter((line) => line.ingredientName.trim() !== '')
      .map((line) => ({
        line,
        factor: line.scalable && line.quantity !== null ? factor : 1,
      }));
  });
  const totals = new Map<string, Total>();
  const withAmount = new Set<string>();
  for (const { line, factor } of lines) {
    const ingredient = ingredientKey(line.ingredientName);
    const measure = measureOf(line.quantity, line.unit);
    const key = `${ingredient}|${measure}`;
    const base = line.quantity === null ? 0 : toBase(line.quantity * factor, line.unit);
    const total = totals.get(key);
    if (total === undefined) {
      totals.set(key, { name: line.ingredientName.trim(), measure, base });
    } else {
      total.base += base;
      // List it under its singular name when one is used.
      if (isSingular(line.ingredientName, ingredient) && !isSingular(total.name, ingredient)) {
        total.name = line.ingredientName.trim();
      }
    }
    if (measure !== 'none') {
      withAmount.add(ingredient);
    }
  }

  const entries: GroceryEntry[] = [];
  for (const [key, { name, measure, base }] of totals) {
    const ingredient = key.slice(0, key.lastIndexOf('|'));
    if (measure === 'none' && withAmount.has(ingredient)) {
      continue;
    }
    const amount =
      measure === 'none'
        ? { quantity: null, unit: null }
        : tidy({ quantity: base, unit: baseUnit(measure) });
    entries.push({ key, name, ...amount, section: sectionForIngredient(name, chosenSections) });
  }
  return entries.sort(compareEntries);
}

/** What was on the list when an item was ticked. */
export type Tick = Readonly<{
  checked: boolean;
  totalQuantity: number | null;
  unit: UnitCode | null;
}>;

/**
 * Whether a ticked item still counts as bought: yes while its total is no
 * bigger than when it was ticked; no once the menu needs more of it, so the
 * user sees the new total and buys the difference.
 */
export function isStillTicked(
  entry: Readonly<{ quantity: number | null; unit: UnitCode | null }>,
  tick: Tick | undefined,
): boolean {
  if (tick === undefined || !tick.checked) {
    return false;
  }
  if (entry.quantity === null) {
    return true;
  }
  if (tick.totalQuantity === null) {
    return false;
  }
  // Rounded totals: allow float noise such as 1.2000000000000002.
  return toBase(entry.quantity, entry.unit) <= toBase(tick.totalQuantity, tick.unit) + 1e-6;
}

/** Grocery items of one store section, in list order. */
export type GrocerySection<T> = Readonly<{ section: StoreSection; items: readonly T[] }>;

/** Groups items by store section, in section order, leaving out empty sections. */
export function groupBySection<T extends Readonly<{ section: StoreSection }>>(
  items: readonly T[],
): GrocerySection<T>[] {
  return STORE_SECTIONS.map((section) => ({
    section,
    items: items.filter((item) => item.section === section),
  })).filter(({ items: sectionItems }) => sectionItems.length > 0);
}
