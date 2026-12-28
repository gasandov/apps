/** The parts of a ZIP file that `zip-writer.ts` and `zip-reader.ts` share. All numbers are little-endian. */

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
