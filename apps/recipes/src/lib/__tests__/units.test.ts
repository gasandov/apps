import { es } from '@/i18n/es';

import { UNIT_CODES } from '@apps/shared';

describe('UNIT_CODES', () => {
  it.each(UNIT_CODES)('%s has Spanish singular and plural labels', (code) => {
    expect(es.units[code].one).not.toBe('');
    expect(es.units[code].other).not.toBe('');
  });

  it('has a label for every code and no extra labels', () => {
    expect(Object.keys(es.units).sort()).toEqual([...UNIT_CODES].sort());
  });
});
