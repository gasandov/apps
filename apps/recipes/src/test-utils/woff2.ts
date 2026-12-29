import { brotliDecompressSync } from 'node:zlib';

/** The tables that WOFF2 names with a number, in its order. After them, a name is spelled out. */
const TABLE_NAMES =
  'cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill';
const KNOWN_TABLES = Array.from({ length: 63 }, (_, index) =>
  TABLE_NAMES.slice(index * 5, index * 5 + 4),
);

/** The bytes of the font's `cmap` table, which says what glyph each character has. */
function characterTable(file: Buffer): Buffer {
  if (file.toString('latin1', 0, 4) !== 'wOF2') {
    throw new Error('Not a WOFF2 file');
  }
  let place = 48;
  const readNumber = () => {
    let value = 0;
    for (;;) {
      const byte = file.readUInt8(place++);
      value = value * 128 + (byte % 128);
      if (byte < 128) return value;
    }
  };
  let start = 0;
  let found: readonly [start: number, end: number] | undefined;
  for (let left = file.readUInt16BE(12); left > 0; left--) {
    const flags = file.readUInt8(place++);
    let tag = KNOWN_TABLES[flags % 64];
    if (tag === undefined) {
      tag = file.toString('latin1', place, place + 4);
      place += 4;
    }
    const length = readNumber();
    // `glyf` and `loca` are packed unless this says 3; the others, only if it isn't 0.
    const version = flags >> 6;
    const isPacked = tag === 'glyf' || tag === 'loca' ? version !== 3 : version !== 0;
    const stored = isPacked ? readNumber() : length;
    if (tag === 'cmap') {
      found = [start, start + stored];
    }
    start += stored;
  }
  if (found === undefined) {
    throw new Error('The font has no cmap table');
  }
  const packedSize = file.readUInt32BE(20);
  return brotliDecompressSync(file.subarray(place, place + packedSize)).subarray(...found);
}

/** The code of every character that a WOFF2 font can draw. */
export function charactersOf(file: Buffer): ReadonlySet<number> {
  const table = characterTable(file);
  const codes = new Set<number>();
  for (let index = 0; index < table.readUInt16BE(2); index++) {
    const start = table.readUInt32BE(4 + index * 8 + 4);
    const format = table.readUInt16BE(start);
    if (format === 4) {
      const segments = table.readUInt16BE(start + 6) / 2;
      const ends = start + 14;
      const starts = ends + segments * 2 + 2;
      const deltas = starts + segments * 2;
      const offsets = deltas + segments * 2;
      for (let segment = 0; segment < segments; segment++) {
        const at = segment * 2;
        const first = table.readUInt16BE(starts + at);
        const offset = table.readUInt16BE(offsets + at);
        for (let code = first; code <= table.readUInt16BE(ends + at); code++) {
          const glyph =
            offset === 0 ? code : table.readUInt16BE(offsets + at + offset + (code - first) * 2);
          // Glyph 0 is the box for what a font doesn't have.
          if (glyph !== 0 && (glyph + table.readUInt16BE(deltas + at)) % 65536 !== 0) {
            codes.add(code);
          }
        }
      }
    } else if (format === 12) {
      for (let group = 0; group < table.readUInt32BE(start + 12); group++) {
        const at = start + 16 + group * 12;
        for (let code = table.readUInt32BE(at); code <= table.readUInt32BE(at + 4); code++) {
          codes.add(code);
        }
      }
    }
  }
  return codes;
}
