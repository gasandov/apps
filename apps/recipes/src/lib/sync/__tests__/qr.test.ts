import { encode } from 'uqr';

import { qrOf } from '../qr';

const LINK = `https://recipes.apps-recipes-api.workers.dev/settings#sync=${'7K2M9QXR'.repeat(4).slice(4)}`;

/** The squares that a path fills, as a camera would see them. */
function squaresOf(path: string, size: number): boolean[][] {
  const squares = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  for (const [, x, y, width] of path.matchAll(/M(\d+) (\d+)h(\d+)v1H\d+z/g)) {
    squares[Number(y)]?.fill(true, Number(x), Number(x) + Number(width));
  }
  return squares;
}

it('draws every dark square, and only those, inside a light border of 4', () => {
  const { path, size } = qrOf(LINK);
  const { data } = encode(LINK, { ecc: 'M', border: 4 });
  const drawn = squaresOf(path, size);
  expect(drawn).toEqual(data);
  const border = drawn.flatMap((row, y) =>
    row.filter((_, x) => Math.min(x, y, size - 1 - x, size - 1 - y) < 4),
  );
  expect(border).not.toContain(true);
  expect(drawn[4]?.slice(4, 12)).toEqual([true, true, true, true, true, true, true, false]);
});

it('keeps the squares large enough for the size on screen', () => {
  expect(qrOf(LINK).size).toBeLessThanOrEqual(49);
});
