import { es } from '../es';

function collectStrings(value: unknown, path: string[] = []): [string, string][] {
  if (typeof value === 'string') return [[path.join('.'), value]];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) => collectStrings(child, [...path, key]));
  }
  return [];
}

describe('Spanish strings', () => {
  const entries = collectStrings(es);

  it('has at least one string', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)('%s is not empty', (_key, text) => {
    expect(text.trim().length).toBeGreaterThan(0);
  });
});

describe('recipe card label', () => {
  it('adds the details after what the card opens', () => {
    expect(es.recipes.cardLabel('Ver receta «Arroz rojo»', 'Mexicana · 35 min')).toBe(
      'Ver receta «Arroz rojo». Mexicana · 35 min',
    );
  });

  it('is only what the card opens when there are no details', () => {
    expect(es.recipes.cardLabel('Ver receta «Arroz rojo»', '')).toBe('Ver receta «Arroz rojo»');
  });
});

describe('recipe filter labels', () => {
  it('says how many filters are on, if any', () => {
    expect(es.recipeFilters.toggle(0)).toBe('Filtros');
    expect(es.recipeFilters.toggle(2)).toBe('Filtros (2)');
  });

  it('counts the results out of all the recipes', () => {
    expect(es.recipeFilters.resultsCount(12, 100)).toBe('12 de 100 recetas');
    expect(es.recipeFilters.resultsCount(1, 1)).toBe('1 de 1 receta');
  });
});

describe('used space', () => {
  it('gives a round figure, or says that it is very little', () => {
    expect(es.deviceStorage.used({ amount: 0, unit: 'MB' })).toBe('Espacio usado: menos de 1 MB');
    expect(es.deviceStorage.used({ amount: 1.3, unit: 'GB' })).toBe(
      'Espacio usado: aproximadamente 1.3 GB',
    );
  });
});
