import { es } from '@/i18n/es';

import { contentsText, countLines, dayOfBackup, photoLines, problemLines } from '../backup-text';

const NONE = {
  new: 0,
  update: 0,
  same: 0,
  repaired: 0,
  newerHere: 0,
  comesBack: 0,
  deletedSample: 0,
  recentlyDeleted: 0,
  photos: 0,
  weeks: 0,
  favorites: 0,
};
const MADE = {
  step: 'made',
  written: { recipes: 3, recentlyDeleted: 0, photos: 0, problems: [] },
  fileName: '',
  sharing: 'shared',
  wasShared: true,
  asksToClose: false,
  linkedPhotos: 0,
  lacksPhotos: false,
} as const;
const photo = (name: string) => ({ kind: 'photo', name }) as const;

it('has a line only for what there is, first what changes', () => {
  expect(countLines(NONE)).toEqual([]);
  expect(countLines({ ...NONE, same: 6, new: 1, photos: 2 })).toEqual([
    '1 receta nueva',
    '2 fotos nuevas',
    '6 recetas que ya tienes',
  ]);
});

it('names a few of the recipes with a problem', () => {
  expect(problemLines([], 'restoring')).toEqual([]);
  expect(problemLines([photo('Mole')], 'making')).toEqual(['No pudimos incluir 1 foto: «Mole».']);
  expect(problemLines(['A', '', 'B', 'C', 'D'].map(photo), 'restoring')).toEqual([
    'No pudimos recuperar 5 fotos: «A», «B», «C» y 2 más.',
  ]);
  expect(problemLines([{ kind: 'recipe', name: '' }], 'restoring')).toEqual([
    'No pudimos leer 1 receta de la copia.',
  ]);
  expect(problemLines([{ kind: 'week', name: '2026-12-21' }], 'restoring')).toEqual([
    'No pudimos leer parte del menú de 1 semana.',
  ]);
});

it('says how to bring the photos that are only in the cloud', () => {
  const inCloud = (name: string) => ({ kind: 'cloudPhoto', name }) as const;
  expect(problemLines([inCloud('Mole')], 'making')).toEqual([
    'Falta 1 foto que está solo en la nube. Para incluirla, conéctate a internet y haz otra copia: «Mole».',
  ]);
  expect(problemLines([inCloud('A'), inCloud('B')], 'making')).toEqual([
    'Faltan 2 fotos que están solo en la nube. Para incluirlas, conéctate a internet y haz otra copia: «A», «B».',
  ]);
});

it('does not count as saved a recipe that can not be restored', () => {
  const written = {
    recipes: 2,
    recentlyDeleted: 0,
    photos: 1,
    problems: [{ kind: 'recipe', name: 'Mole' } as const],
  };
  expect(contentsText({ ...MADE, written })).toBe('Tiene 2 recetas y 1 foto.');
  expect(contentsText({ ...MADE, written: { ...written, recentlyDeleted: 1 } })).toBe(
    'Tiene 2 recetas y 1 foto. También guarda 1 receta de «Eliminadas recientemente».',
  );
});

it('says which photos are not in a copy', () => {
  const { photosElsewhere, otherDevices } = es.backup.made;
  expect(photoLines(MADE, false)).toEqual([]);
  expect(photoLines({ ...MADE, lacksPhotos: true }, false)).toEqual([photosElsewhere]);
  expect(photoLines({ ...MADE, lacksPhotos: true }, true)).toEqual([otherDevices]);
  expect(photoLines({ ...MADE, linkedPhotos: 1 }, false)).toEqual([
    'Además, 1 foto es un enlace a un sitio web: no está en el archivo y depende de ese sitio.',
  ]);
});

it('says the day of the backup', () => {
  expect(dayOfBackup(new Date(2026, 11, 27, 9).getTime())).toBe(
    'Copia del 27 de diciembre de 2026.',
  );
});
