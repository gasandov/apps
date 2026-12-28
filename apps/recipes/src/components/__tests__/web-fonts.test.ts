import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import packageCodes from '@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/FontAwesome6Free.json';

import { charactersOf } from '@/test-utils/woff2';

import codes from '../icon-codes.json';
import { OUTLINABLE_ICONS, SOLID_ICONS } from '../icon-names';

const charactersIn = (name: string) =>
  charactersOf(readFileSync(join(__dirname, '../../../assets/fonts', `${name}.woff2`)));

/** Run `uv run scripts/make-web-fonts.py` in apps/recipes if one of these fails. */
describe('icons on web', () => {
  const codeByName = new Map(Object.entries(codes));
  const missingFrom = (font: string, names: readonly string[]) => {
    const characters = charactersIn(font);
    return names.filter((name) => !characters.has(codeByName.get(name) ?? -1));
  };

  test('the solid font has every icon of the app', () => {
    expect(missingFrom('recetas-icons-solid', [...SOLID_ICONS, ...OUTLINABLE_ICONS])).toEqual([]);
  });

  test('the outline font has every icon with an outline', () => {
    expect(missingFrom('recetas-icons-outline', OUTLINABLE_ICONS)).toEqual([]);
  });

  test('every icon has the code that Font Awesome gives it', () => {
    const names = [...SOLID_ICONS, ...OUTLINABLE_ICONS].toSorted();
    expect(packageCodes).toMatchObject(codes);
    expect(Object.keys(codes).toSorted()).toEqual(names);
  });

  test('an icon that nobody added is missing', () => {
    expect(missingFrom('recetas-icons-outline', ['gear', 'rocket'])).toEqual(['gear', 'rocket']);
  });
});

describe.each(['regular', 'medium', 'bold'])('DM Sans %s on web', (weight) => {
  test('has the letters and symbols of recipes', () => {
    const characters = charactersIn(`dm-sans-${weight}`);
    const needed = 'aZ09áéíóúüñÑ¿¡çãøßłőşžŽœ½¼¾°×÷±–—‘’“”«»…•€$%&()/·';
    expect([...needed].filter((letter) => !characters.has(letter.codePointAt(0) ?? 0))).toEqual([]);
  });
});
