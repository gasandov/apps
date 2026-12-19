import { es } from '@/i18n/es';

import {
  STORE_SECTIONS,
  ingredientKey,
  isStoreSection,
  sectionForIngredient,
  type StoreSection,
} from '../store-sections';

describe('STORE_SECTIONS', () => {
  it('has a Spanish label for every section and no extra labels', () => {
    expect(Object.keys(es.groceryList.sections).sort()).toEqual([...STORE_SECTIONS].sort());
    for (const section of STORE_SECTIONS) {
      expect(es.groceryList.sections[section]).not.toBe('');
    }
  });

  it('recognizes section codes', () => {
    expect(isStoreSection('produce')).toBe(true);
    expect(isStoreSection('verduras')).toBe(false);
  });
});

describe('ingredientKey', () => {
  it.each([
    ['Jitomates', 'jitomate'],
    ['  Chiles   Poblanos ', 'chile poblano'],
    ['limones', 'limon'],
    ['Champiñones', 'champinon'],
    ['frijoles', 'frijol'],
    ['nueces', 'nuez'],
    ['elotes', 'elote'],
    ['flores de calabaza', 'flor de calabaza'],
    ['arroz', 'arroz'],
    ['res', 'res'],
    ['salsas verdes', 'salsa verde'],
    ['tamales', 'tamal'],
    ['sal', 'sal'],
  ])('writes "%s" as "%s"', (name, key) => {
    expect(ingredientKey(name)).toBe(key);
  });
});

describe('sectionForIngredient', () => {
  it.each([
    ['Jitomate', 'produce'],
    ['jitomates', 'produce'],
    ['Limones', 'produce'],
    ['chiles poblanos', 'produce'],
    ['Pechuga de pollo', 'meat'],
    ['huevos', 'dairy'],
    ['Queso Oaxaca', 'dairy'],
    ['tortillas de maíz', 'bakery'],
    ['caldo de pollo', 'pantry'],
    ['Aceite de oliva', 'pantry'],
    ['azúcar', 'pantry'],
    ['hoja de laurel', 'spices'],
    ['Hojas de laurel', 'spices'],
    ['chile en polvo', 'spices'],
    ['nopales', 'produce'],
    ['frijoles negros', 'pantry'],
    ['nueces', 'pantry'],
    ['sal', 'spices'],
    ['agua', 'drinks'],
    ['servilletas', 'other'],
    ['', 'other'],
  ])('puts "%s" in %s', (name, section) => {
    expect(sectionForIngredient(name)).toBe(section);
  });

  it('prefers the whole name over its first word', () => {
    expect(sectionForIngredient('atún fresco')).toBe('meat');
    expect(sectionForIngredient('atún en lata')).toBe('pantry');
  });

  it('uses the section the user chose, matched by normalized name', () => {
    const chosen = new Map<string, StoreSection>([['salsa verde', 'produce']]);
    expect(sectionForIngredient('  Salsa   Verde ', chosen)).toBe('produce');
    expect(sectionForIngredient('salsas verdes', chosen)).toBe('produce');
    expect(sectionForIngredient('salsa roja', chosen)).toBe('pantry');
  });
});
