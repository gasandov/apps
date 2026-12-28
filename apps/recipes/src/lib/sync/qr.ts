import { encode } from 'uqr';

/** The light border that cameras need around a QR, in squares. The standard asks for 4. */
const QUIET_ZONE = 4;

export type Qr = Readonly<{
  /** The dark squares as one SVG path, a square being 1 × 1. */
  path: string;
  /** Squares on each side, with the quiet zone. */
  size: number;
}>;

/**
 * Error correction M (15%) and not more: a screen doesn't get dirty or torn, and larger squares
 * are easier to read from afar.
 */
export function qrOf(text: string): Qr {
  const { data, size } = encode(text, { ecc: 'M', border: QUIET_ZONE });
  return { path: data.map(pathOfRow).join(''), size };
}

/** One rectangle for each run of dark squares. */
function pathOfRow(row: readonly boolean[], y: number): string {
  let path = '';
  for (let x = 0; x < row.length; x += 1) {
    const start = x;
    while (row[x]) x += 1;
    if (x > start) path += `M${start} ${y}h${x - start}v1H${start}z`;
  }
  return path;
}
