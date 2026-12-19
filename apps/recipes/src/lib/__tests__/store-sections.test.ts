import { es } from '@/i18n/es';

import {
  STORE_SECTIONS,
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
    expect(sectionForIngredient('salsa roja', chosen)).toBe('pantry');
  });
});
