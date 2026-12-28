/** What `zip-writer.ts` and `zip-reader.ts` share. All numbers in a ZIP are little-endian. */

export const LOCAL_HEADER = { signature: 0x04034b50, size: 30 } as const;
export const DIRECTORY_ENTRY = { signature: 0x02014b50, size: 46 } as const;
export const DIRECTORY_END = { signature: 0x06054b50, size: 22 } as const;

/**
 * ZIP64 is for what doesn't fit in the numbers above. Some programs use it for small
 * files too. A number that is all ones is somewhere else: in the extra data of its
 * entry, or in a second end that `ZIP64_LOCATOR`, right before the usual one, points to.
 */
export const ZIP64_LOCATOR = { signature: 0x07064b50, size: 20 } as const;
export const ZIP64_END = { signature: 0x06064b50, size: 56 } as const;
export const ZIP64_EXTRA = 0x0001;
export const ELSEWHERE_16 = 0xffff;
export const ELSEWHERE_32 = 0xffffffff;

export const STORED = 0;
export const DEFLATED = 8;

/** Bits of the flags of an entry. */
export const ENCRYPTED = 0x0001;
/** The sizes come after the content, and the local header has none. */
export const SIZES_AFTER = 0x0008;
export const UTF8_NAME = 0x0800;

/**
 * What a byte does to the checksum when 0, 1, 2 or 3 more bytes come after it: 256
 * numbers for each. With them, four bytes take one step.
 */
const CRC_TABLE = new Uint32Array(4 * 256);
for (let byte = 0; byte < 256; byte++) {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) {
    value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  CRC_TABLE[byte] = value;
}
for (let at = 256; at < CRC_TABLE.length; at++) {
  const value = CRC_TABLE[at - 256] ?? 0;
  CRC_TABLE[at] = (value >>> 8) ^ (CRC_TABLE[value & 0xff] ?? 0);
}

/**
 * The checksum that a ZIP has for each file. fflate neither checks it nor exports its
 * own. Phones run this without compiling it, over every byte of every photo, so it
 * goes four bytes at a time.
 */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  let at = 0;
  for (const end = bytes.length - 3; at < end; at += 4) {
    crc ^=
      (bytes[at] ?? 0) |
      ((bytes[at + 1] ?? 0) << 8) |
      ((bytes[at + 2] ?? 0) << 16) |
      ((bytes[at + 3] ?? 0) << 24);
    crc =
      (CRC_TABLE[768 + (crc & 0xff)] ?? 0) ^
      (CRC_TABLE[512 + ((crc >>> 8) & 0xff)] ?? 0) ^
      (CRC_TABLE[256 + ((crc >>> 16) & 0xff)] ?? 0) ^
      (CRC_TABLE[crc >>> 24] ?? 0);
  }
  for (; at < bytes.length; at++) {
    crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ (bytes[at] ?? 0)) & 0xff] ?? 0);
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
