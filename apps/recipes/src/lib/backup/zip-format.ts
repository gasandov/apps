/** What `zip-writer.ts` and `zip-reader.ts` share. All numbers in a ZIP are little-endian. */

export const LOCAL_HEADER = { signature: 0x04034b50, size: 30 } as const;
export const DIRECTORY_ENTRY = { signature: 0x02014b50, size: 46 } as const;
export const DIRECTORY_END = { signature: 0x06054b50, size: 22 } as const;

export const STORED = 0;
export const DEFLATED = 8;

/** Bits of the flags of an entry. */
export const ENCRYPTED = 0x0001;
/** The sizes come after the content, and the local header has none. */
export const SIZES_AFTER = 0x0008;
export const UTF8_NAME = 0x0800;

const TABLE = Uint32Array.from({ length: 256 }, (_entry, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return value;
});

/** The checksum that a ZIP has for each file. fflate neither checks it nor exports its own. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = (crc >>> 8) ^ (TABLE[(crc ^ byte) & 0xff] ?? 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Longest work without a pause, so that the screen still answers. */
const MAX_BUSY_MS = 30;

/**
 * Returns a function to await between pieces of long work. It lets the app draw
 * and answer whenever the last pause was too long ago.
 */
export function createBreather(): () => Promise<void> {
  let lastPause = Date.now();
  return async () => {
    if (Date.now() - lastPause > MAX_BUSY_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastPause = Date.now();
    }
  };
}
